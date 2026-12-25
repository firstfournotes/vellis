import { browser } from '@wdio/globals';
import fs from 'node:fs';
import path from 'node:path';
import {
	clearCapturedIpc,
	emitMenu,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	shot,
	waitForAppMounted,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * Issue #1041 — two Machines sheets open at once (the document window's File ▸ SSH Machines… and the Agents window's
 * Machines…), each holding the list it read when it opened: a host added in one window and then another host added
 * in the other (whose list is old) both stay in settings.json, and a host unchecked in one window stays removed when
 * the other (old) window adds a host. Checked on a webdriver build against the real `agents_ssh_hosts` /
 * `agents_set_remote_hosts` (no test-only switch in the app).
 *
 * The sandbox: run-gate-spec.sh `issue1041` runs the app with HOME = a throwaway folder under its per-run temp dir
 * (scripts/e2e-launch.sh, VELLIS_E2E_APP_HOME) and XDG_CONFIG_HOME = that home's .config, and seeds
 * `$XDG_CONFIG_HOME/vellis/settings.json` = {"agents.remoteHosts": []} (its path in VELLIS_GATE_ISSUE1041_SETTINGS). The
 * spec reads and judges only that file; the user's own settings.json (~/.config/vellis/settings.json) and ~/.ssh are
 * never read or written. The throwaway home has no ~/.ssh/config, so the sheets list only the chosen hosts.
 *
 * The hosts are `gate1041a@127.0.0.1:9`, `gate1041b@127.0.0.1:9`, `gate1041c@127.0.0.1:9` (loopback, the discard
 * port, the way issue1040-gate and req98s2-fixtures.sh do it): once they are saved the Agents window's pollers may try
 * ssh to them, and that must not leave this Mac (a name like host-a.example would still send a DNS query out).
 *
 * The flow:
 *   - G0  the precondition: settings.json is there, is JSON, and its `agents.remoteHosts` is an empty array
 *   - G1  the document window: File ▸ SSH Machines…'s event (`menu_ssh_machines`) opens the sheet (sent again every
 *         second, up to 20 s, while no sheet is there: the page's listener is registered after the body has children,
 *         and an event before it is dropped; never again once the sheet is there); agents_show_window,
 *         the webdriver session switches to the window labelled `agents`, Machines… is pressed. Both sheets show no
 *         checked host (the list each read when it opened)
 *   - G2  the document window: A typed into Other host, Add → `agents_set_remote_hosts` answered ok → settings.json
 *         holds A (waited for)
 *   - G3  the Agents window (its sheet still shows the list it read: no A — when it does show A the stale case is not
 *         reached and the run stops as `environment`): B typed, Add → answered ok →
 *         judged: settings.json's `agents.remoteHosts` holds A and B (the bug: B only)
 *   - G4  the Agents window (it read the list again after its own save): A is unchecked → answered ok → settings.json
 *         has no A (waited for); the document window (its sheet still shows A checked and no B — else `environment`):
 *         C typed, Add → answered ok →
 *         judged: settings.json's `agents.remoteHosts` has no A, and holds B and C (the bug: A and C, B lost)
 *   - Done in both sheets; the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 * One JSON line per judgement in `$VELLIS_GATE_SHOTS/issue1041-report.jsonl` (`pass` true / false; a line without
 * `pass` is a fact).
 *
 * Do not run it while the screen is locked (the webviews of a locked session may not draw or answer; the results
 * would be the environment's, not the product's). No real input and no Accessibility permission are needed.
 *
 * Build and run:
 *   pnpm tauri build --debug --no-bundle -f webdriver
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate1041
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate1041 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh issue1041
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`. axtool is only what lib.sh requires; this spec does not
 * use it.) Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const REPORT = 'issue1041-report.jsonl';
const SETTINGS = process.env.VELLIS_GATE_ISSUE1041_SETTINGS ?? '';

/** src-tauri/src/settings.rs REMOTE_HOSTS_KEY. */
const REMOTE_HOSTS_KEY = 'agents.remoteHosts';
/** Loopback, the discard port: never leaves this Mac. */
const HOST_A = 'gate1041a@127.0.0.1:9';
const HOST_B = 'gate1041b@127.0.0.1:9';
const HOST_C = 'gate1041c@127.0.0.1:9';
/** $lib/dashboard-tmux MENU_SSH_MACHINES_EVENT (File ▸ SSH Machines…). */
const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines';
const SAVE_COMMAND = 'agents_set_remote_hosts';
const READ_COMMAND = 'agents_ssh_hosts';
/** src-tauri/src/agents AGENTS_WINDOW_LABEL. */
const AGENTS_LABEL = 'agents';

const SHEET = '[data-testid="machines-sheet"]';
const ADD_INPUT = `${SHEET} [data-testid="machines-add-input"]`;
const ADD_BUTTON = `${SHEET} [data-testid="machines-add"]`;
const MACHINES_BUTTON = '[data-testid="agents-machines"]';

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
/** A precondition that is not the product's: the run stops as `environment`. */
class EnvironmentStop extends Error {}
function environment(gate: string, item: string, extra: Record<string, unknown> = {}): never {
	report(REPORT, { gate, item, environment: true, ...extra });
	throw new EnvironmentStop(`environment: ${gate}: ${item}`);
}

async function waitFor<T>(read: () => Promise<T>, done: (v: T) => boolean, timeout: number, every = 200): Promise<{ ok: boolean; value: T }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!done(value)) {
		if (Date.now() >= deadline) return { ok: false, value };
		await browser.pause(every);
		value = await read();
	}
	return { ok: true, value };
}

// --- settings.json (the throwaway home's only) -----------------------------------------------------

function settingsHosts(): string[] | null {
	try {
		const value = (JSON.parse(fs.readFileSync(SETTINGS, 'utf-8')) as Record<string, unknown>)[REMOTE_HOSTS_KEY];
		return Array.isArray(value) && value.every((h) => typeof h === 'string') ? (value as string[]) : null;
	} catch {
		return null;
	}
}
async function waitForSettings(done: (hosts: string[] | null) => boolean, timeout = 10_000) {
	return waitFor(async () => settingsHosts(), done, timeout);
}

// --- windows -----------------------------------------------------------------------------------

let docHandle = '';
let agentsOpened = false;

async function inDocument(): Promise<void> {
	await browser.switchToWindow(docHandle);
}
async function inAgents(): Promise<void> {
	await browser.switchToWindow(AGENTS_LABEL);
}

// --- the sheet (of the window the session is in) ----------------------------------------------------

interface SheetReading {
	open: boolean;
	value: string | null;
	addDisabled: boolean | null;
	/** Each listed host and whether its box is checked. */
	entries: Array<{ host: string; checked: boolean }>;
	errors: string[];
}

async function readSheet(): Promise<SheetReading> {
	return browser.execute((sheetSel: string, inputSel: string, buttonSel: string) => {
		const sheet = document.querySelector(sheetSel);
		const input = document.querySelector<HTMLInputElement>(inputSel);
		const button = document.querySelector<HTMLButtonElement>(buttonSel);
		const prefix = 'machine-check-';
		const entries = Array.from(sheet?.querySelectorAll<HTMLInputElement>(`input[data-testid^="${prefix}"]`) ?? []).map((box) => ({
			host: (box.getAttribute('data-testid') ?? '').slice(prefix.length),
			checked: box.checked,
		}));
		const errors = Array.from(sheet?.querySelectorAll<HTMLElement>('[data-testid="machines-add-error"]') ?? []).map((e) => (e.textContent ?? '').trim());
		return {
			open: !!sheet,
			value: input ? input.value : null,
			addDisabled: button ? button.disabled : null,
			entries,
			errors,
		};
	}, SHEET, ADD_INPUT, ADD_BUTTON);
}
function checkedHosts(s: SheetReading): string[] {
	return s.entries.filter((e) => e.checked).map((e) => e.host);
}

/** Type into Other host the way the page sees typing: the value, then an `input` event. */
async function typeIntoField(value: string): Promise<boolean> {
	return browser.execute((sel: string, v: string) => {
		const input = document.querySelector<HTMLInputElement>(sel);
		if (!input) return false;
		input.focus();
		input.value = v;
		input.dispatchEvent(new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText', isComposing: false }));
		return true;
	}, ADD_INPUT, value);
}

async function pressAdd(): Promise<boolean> {
	return browser.execute((sel: string) => {
		const button = document.querySelector<HTMLButtonElement>(sel);
		if (!button || button.disabled) return false;
		button.click();
		return true;
	}, ADD_BUTTON);
}

/** Click a host's box (it toggles and fires `change`, as a real click does). */
async function clickCheck(host: string): Promise<boolean> {
	return browser.execute((sheetSel: string, h: string) => {
		const box = document.querySelector<HTMLInputElement>(`${sheetSel} input[data-testid="machine-check-${CSS.escape(h)}"]`);
		if (!box) return false;
		box.click();
		return true;
	}, SHEET, host);
}

async function pressDone(): Promise<boolean> {
	return browser.execute((sel: string) => {
		const done = document.querySelector<HTMLButtonElement>(`${sel} [data-testid="machines-done"]`);
		if (!done) return false;
		done.click();
		return true;
	}, SHEET);
}

/** The answered `agents_set_remote_hosts` calls of this window so far. */
async function saves(): Promise<CapturedIpc[]> {
	return (await readCapturedIpc()).filter((c) => c.cmd === SAVE_COMMAND && c.done === true);
}
/** The answered `agents_ssh_hosts` calls of this window so far. */
async function reads(): Promise<CapturedIpc[]> {
	return (await readCapturedIpc()).filter((c) => c.cmd === READ_COMMAND && c.done === true);
}

/**
 * In the window the session is in: type `host` into Other host and press Add; wait for the save's answer and for the
 * list to be read again after it (the page does that either way). Answers the save (null when none came).
 */
async function addInThisWindow(gate: string, where: string, host: string): Promise<CapturedIpc | null> {
	const savesBefore = (await saves()).length;
	const readsBefore = (await reads()).length;
	if (!(await typeIntoField(host))) environment(gate, `${where}: the Other host field is not there`);
	const typed = await waitFor(readSheet, (s) => s.value === host && s.addDisabled === false, 5_000);
	if (!typed.ok) environment(gate, `${where}: the typed host is not in the field, or Add is not enabled for it`, { sheet: typed.value });
	judge(gate, `${where}: Add is enabled and pressed`, await pressAdd());
	const answered = await waitFor(saves, (list) => list.length > savesBefore, 15_000);
	const save = answered.value[savesBefore] ?? null;
	fact(gate, `${where}: agents_set_remote_hosts after Add`, { save });
	await waitFor(reads, (list) => list.length > readsBefore, 10_000);
	return save;
}

/**
 * In the document window: send File ▸ SSH Machines…'s event until its sheet is there, then wait for its Other host field
 * and Add. `waitForAppMounted` only sees that the body has children; the page registers its `listen(menu_ssh_machines)`
 * later (asynchronously, in onMount), and an event that comes before that is dropped. So the event is sent again every
 * `every` ms while no sheet is there, and never again once one is: the page's handler only opens (it does not toggle),
 * but each event reads the list again, and the sheet is the subject of the gate.
 */
async function openDocumentSheet(timeout = 20_000, every = 1_000): Promise<{ ok: boolean; value: SheetReading; emits: number }> {
	const deadline = Date.now() + timeout;
	let emits = 0;
	let sheet = await readSheet();
	while (!sheet.open) {
		if (Date.now() >= deadline) return { ok: false, value: sheet, emits };
		await emitMenu(MENU_SSH_MACHINES_EVENT);
		emits += 1;
		const waited = await waitFor(readSheet, (s) => s.open, Math.min(every, Math.max(0, deadline - Date.now())));
		sheet = waited.value;
	}
	const ready = await waitFor(readSheet, (s) => s.open && s.value !== null && s.addDisabled !== null, Math.max(0, deadline - Date.now()));
	return { ...ready, emits };
}

function sentHosts(save: CapturedIpc | null): unknown {
	return (save?.args as { hosts?: unknown } | null)?.hosts ?? null;
}

// --- the run -------------------------------------------------------------------------------------

describe('Issue #1041 gate: hosts added in two Machines sheets (each with the list it read) all stay', function () {
	this.timeout(300_000);
	let ready = false;
	let addedA = false;
	let addedB = false;
	let stopped = false;

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		docHandle = await browser.getWindowHandle();
		await installGateRecorder();
		await setIpcCapture([SAVE_COMMAND, READ_COMMAND]);
		fact('setup', 'the app is up', { settings: SETTINGS, docHandle });
	});

	afterEach(async function () {
		if (!DEVICE) return;
		const t = this.currentTest;
		if (t?.state === 'failed') {
			if (t.err instanceof EnvironmentStop || String(t.err ?? '').includes('environment:')) {
				stopped = true;
			} else {
				report(REPORT, { gate: 'failed', test: t.title, error: String(t.err ?? '') });
				fails.push(`it failed: ${t.title}`);
			}
		}
	});

	after(async function () {
		if (!DEVICE) return;
		if (agentsOpened) {
			await inAgents().catch(() => undefined);
			await restoreGateRecorder().catch(() => undefined);
		}
		await inDocument().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
		report(REPORT, { gate: 'teardown', fails, stopped, [REMOTE_HOSTS_KEY]: settingsHosts() });
	});

	it('G0: settings.json (the throwaway home’s) is there, is JSON, and chooses no host', () => {
		if (SETTINGS === '') environment('G0', 'VELLIS_GATE_ISSUE1041_SETTINGS is not set: run through run-gate-spec.sh issue1041');
		if (!fs.existsSync(SETTINGS)) environment('G0', 'settings.json is not there (run-gate-spec.sh issue1041 seeds it)', { settings: SETTINGS });
		const home = process.env.HOME ?? '';
		if (home !== '' && path.resolve(SETTINGS) === path.resolve(home, '.config', 'vellis', 'settings.json')) {
			environment('G0', 'settings.json is the user’s own (not the throwaway home’s): refusing', { settings: SETTINGS });
		}
		const hosts = settingsHosts();
		fact('G0', 'settings.json before', { [REMOTE_HOSTS_KEY]: hosts });
		if (hosts === null || hosts.length !== 0) environment('G0', `settings.json's ${REMOTE_HOSTS_KEY} is not an empty array`, { hosts });
	});

	it('G1: both sheets are open, each with the list it read (no host chosen)', async () => {
		await inDocument();
		const docSheet = await openDocumentSheet();
		fact('G1', 'File ▸ SSH Machines…’s event sent to the document window (again while no sheet was there)', { emits: docSheet.emits });
		if (!docSheet.ok) environment('G1', 'File ▸ SSH Machines…’s event did not open the document window’s sheet with its Other host field', { sheet: docSheet.value, emits: docSheet.emits });

		const shown = await invokeFromPage<null>('agents_show_window');
		fact('G1', 'agents_show_window from the document window', { ok: shown.ok, error: shown.error });
		let handles: string[] = [];
		const found = await waitFor(
			async () => {
				handles = await browser.getWindowHandles();
				return handles.includes(AGENTS_LABEL);
			},
			(v) => v,
			15_000,
			300,
		);
		if (!found.ok) environment('G1', 'the Agents window (label "agents") did not appear after agents_show_window', { handles });
		await inAgents();
		agentsOpened = true;
		await waitForAppMounted();
		const view = await waitFor(
			async () => browser.execute((sel: string) => !!document.querySelector(sel), MACHINES_BUTTON),
			(v) => v,
			20_000,
		);
		if (!view.ok) environment('G1', 'the Agents window shows no Machines… button');
		await installGateRecorder();
		await setIpcCapture([SAVE_COMMAND, READ_COMMAND]);
		await browser.execute((sel: string) => document.querySelector<HTMLElement>(sel)?.click(), MACHINES_BUTTON);
		const agentsSheet = await waitFor(readSheet, (s) => s.open && s.value !== null && s.addDisabled !== null, 15_000);
		if (!agentsSheet.ok) environment('G1', 'the Agents window’s Machines… did not open its sheet with its Other host field', { sheet: agentsSheet.value });
		await clearCapturedIpc();
		fact('G1', 'the Agents window’s sheet', { sheet: agentsSheet.value });
		judge('G1', 'the Agents window’s sheet chooses no host', checkedHosts(agentsSheet.value).length === 0, { checked: checkedHosts(agentsSheet.value) });

		await inDocument();
		await clearCapturedIpc();
		const doc = await readSheet();
		fact('G1', 'the document window’s sheet', { sheet: doc });
		judge('G1', 'the document window’s sheet is still open and chooses no host', doc.open && checkedHosts(doc).length === 0, { checked: checkedHosts(doc) });
		fact('G1', 'screenshot', { file: await shot('issue1041-g1-document-sheet').catch((e) => String(e)) });
		ready = true;
	});

	it('G2: the document window adds A → settings.json holds A', async () => {
		if (!ready) throw new Error('environment: G1 did not pass');
		await inDocument();
		const save = await addInThisWindow('G2', 'the document window', HOST_A);
		judge('G2', 'agents_set_remote_hosts answered ok', !!save && save.ok, { save });
		const written = await waitForSettings((h) => h !== null && h.includes(HOST_A));
		judge('G2', `settings.json's ${REMOTE_HOSTS_KEY} holds A`, written.ok, { hosts: written.value });
		addedA = written.ok;
	});

	it('G3: the Agents window (its list is old: no A) adds B → settings.json holds A and B', async () => {
		if (!addedA) throw new Error('environment: G2 did not add A');
		await inAgents();
		const before = await readSheet();
		fact('G3', 'the Agents window’s sheet before the add', { sheet: before });
		if (checkedHosts(before).includes(HOST_A)) {
			environment('G3', 'the Agents window’s sheet already shows A (it read the list again): the old list of the Issue is not reached', { sheet: before });
		}
		const save = await addInThisWindow('G3', 'the Agents window', HOST_B);
		fact('G3', 'the list the Agents window sent (its old list + B)', { hosts: sentHosts(save) });
		judge('G3', 'agents_set_remote_hosts answered ok', !!save && save.ok, { save });
		const both = await waitForSettings((h) => h !== null && h.includes(HOST_A) && h.includes(HOST_B), 5_000);
		judge('G3', `settings.json's ${REMOTE_HOSTS_KEY} holds both A (added in the document window) and B`, both.ok, { hosts: both.value });
		judge('G3', 'each once', !!both.value && both.value.filter((h) => h === HOST_A).length === 1 && both.value.filter((h) => h === HOST_B).length === 1, {
			hosts: both.value,
		});
		const after = await waitFor(readSheet, (s) => checkedHosts(s).includes(HOST_A) && checkedHosts(s).includes(HOST_B), 5_000);
		judge('G3', 'the Agents window’s sheet (read again after its save) shows A and B checked', after.ok, { sheet: after.value });
		fact('G3', 'screenshot', { file: await shot('issue1041-g3-agents-sheet').catch((e) => String(e)) });
		addedB = both.ok;
	});

	it('G4: the Agents window unchecks A; the document window (its list is old: A, no B) adds C → no A, B and C', async () => {
		if (!addedB) throw new Error('environment: G3 did not keep A and B');
		await inAgents();
		const savesBefore = (await saves()).length;
		judge('G4', 'A’s box is clicked in the Agents window', await clickCheck(HOST_A));
		const answered = await waitFor(saves, (list) => list.length > savesBefore, 15_000);
		const uncheck = answered.value[savesBefore] ?? null;
		fact('G4', 'agents_set_remote_hosts after unchecking A', { save: uncheck, hosts: sentHosts(uncheck) });
		judge('G4', 'agents_set_remote_hosts answered ok (uncheck)', !!uncheck && uncheck.ok, { save: uncheck });
		const removed = await waitForSettings((h) => h !== null && !h.includes(HOST_A) && h.includes(HOST_B));
		judge('G4', `settings.json's ${REMOTE_HOSTS_KEY} has no A and still B after the uncheck`, removed.ok, { hosts: removed.value });

		await inDocument();
		const before = await readSheet();
		fact('G4', 'the document window’s sheet before the add', { sheet: before });
		const old = checkedHosts(before);
		if (!old.includes(HOST_A) || old.includes(HOST_B)) {
			environment('G4', 'the document window’s sheet does not show its old list (A checked, no B): the old list of the Issue is not reached', { sheet: before });
		}
		const save = await addInThisWindow('G4', 'the document window', HOST_C);
		fact('G4', 'the list the document window sent (its old list + C)', { hosts: sentHosts(save) });
		judge('G4', 'agents_set_remote_hosts answered ok (add C)', !!save && save.ok, { save });
		const final = await waitForSettings((h) => h !== null && h.includes(HOST_C), 5_000);
		const hosts = final.value ?? [];
		judge('G4', `settings.json's ${REMOTE_HOSTS_KEY} holds C`, hosts.includes(HOST_C), { hosts });
		judge('G4', 'A (unchecked in the Agents window) stays removed', !hosts.includes(HOST_A), { hosts });
		judge('G4', 'B (added in the Agents window) stays', hosts.includes(HOST_B), { hosts });
		judge('G4', 'nothing else, each once', hosts.length === 2, { hosts });
		fact('G4', 'screenshot', { file: await shot('issue1041-g4-document-sheet').catch((e) => String(e)) });

		judge('G4', 'Done is pressed in the document window', await pressDone());
		await inAgents();
		judge('G4', 'Done is pressed in the Agents window', await pressDone());
		await inDocument();
		fact('G4', 'settings.json at the end', { [REMOTE_HOSTS_KEY]: settingsHosts() });
	});

	it('verdict: every judgement passed', function () {
		if (stopped) {
			fact('verdict', 'stopped as environment (see the environment lines)', { fails });
			throw new Error('issue1041 gate: stopped as environment');
		}
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`issue1041 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
