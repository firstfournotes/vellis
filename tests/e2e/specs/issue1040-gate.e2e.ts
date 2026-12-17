import { browser } from '@wdio/globals';
import fs from 'node:fs';
import path from 'node:path';
import {
	clearCapturedIpc,
	emitMenu,
	installGateRecorder,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	shot,
	waitForAppMounted,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * Issue #1040 — the Machines sheet keeps the Other host text when the save fails, and says so in one line. Checked on a
 * webdriver build against the real `agents_set_remote_hosts`: the throwaway home's settings.json is made read-only
 * (chmod 0444), so the real command fails to write it ("Settings file could not be written (…)") — no test-only switch
 * in the app. Then the mode is put back and the same text is added again.
 *
 * The flow (the document window, File ▸ SSH Machines…'s event `menu_ssh_machines`):
 *   - G0  the precondition: settings.json is there (run-gate-spec.sh `issue1040` seeds it), is JSON, and its
 *         `agents.remoteHosts` (src-tauri/src/settings.rs REMOTE_HOSTS_KEY) does not hold the host yet
 *   - G1  settings.json made read-only → the sheet opens → `gate1040@127.0.0.1:9` is typed into Other host (value + an
 *         `input` event) → a plain Enter (a keydown, keyCode 13, no composition, no repeat) →
 *         precondition: the page asked `agents_set_remote_hosts` and Rust answered an error naming the settings file
 *         (when it did not — e.g. a user who may write a 0444 file — the gate stops as `environment`, not as a failure);
 *         judged: the text stays in the field; one `machines-add-error` line after the field, its words hold
 *         "Settings file could not be written"; the field's aria-describedby names it; aria-invalid is not "true";
 *         settings.json is byte for byte as it was
 *   - G2  the text is changed (another host) → the line is gone; the text is put back
 *   - G3  the mode of settings.json put back → Add is pressed → `agents_set_remote_hosts` answered ok → the field is
 *         empty, no line, and settings.json's `agents.remoteHosts` holds the host
 *   - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 * One JSON line per judgement in `$VELLIS_GATE_SHOTS/issue1040-report.jsonl` (`pass` true / false; a line without `pass`
 * is a fact). The mode of settings.json is put back in `after` whatever happened.
 *
 * The host is `gate1040@127.0.0.1:9` (loopback, the discard port): once it is saved the app may try ssh to it, and that
 * must not leave this Mac (req98s2-fixtures.sh uses an unreachable user@127.0.0.1:<port> the same way).
 *
 * Build and run (no screen lock; no real input, no Accessibility permission needed):
 *   pnpm tauri build --debug --no-bundle -f webdriver
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate1040
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate1040 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh issue1040
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`. axtool is only what lib.sh requires; this spec does not use
 * it.) run-gate-spec.sh `issue1040` makes a root with one Markdown file, seeds `$XDG_CONFIG_HOME/vellis/settings.json`
 * (`{"agents.remoteHosts": []}`) and passes its path as VELLIS_GATE_ISSUE1040_SETTINGS. Runs only under that script
 * (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const REPORT = 'issue1040-report.jsonl';
const SETTINGS =
	process.env.VELLIS_GATE_ISSUE1040_SETTINGS ??
	(process.env.XDG_CONFIG_HOME ? path.join(process.env.XDG_CONFIG_HOME, 'vellis', 'settings.json') : '');

/** src-tauri/src/settings.rs REMOTE_HOSTS_KEY. */
const REMOTE_HOSTS_KEY = 'agents.remoteHosts';
/** The host added (loopback, the discard port: never leaves this Mac). */
const HOST = 'gate1040@127.0.0.1:9';
/** Another addable host, typed over the failed text (G2). */
const OTHER_HOST = 'gate1040b@127.0.0.1:9';
/** The start of the command's error when settings.json cannot be written (src-tauri/src/settings.rs set_remote_hosts). */
const WRITE_FAILED = 'Settings file could not be written';
/** $lib/dashboard-tmux MENU_SSH_MACHINES_EVENT (File ▸ SSH Machines…). */
const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines';
const SAVE_COMMAND = 'agents_set_remote_hosts';

const SHEET = '[data-testid="machines-sheet"]';
const ADD_INPUT = `${SHEET} [data-testid="machines-add-input"]`;
const ADD_BUTTON = `${SHEET} [data-testid="machines-add"]`;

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

// --- settings.json -----------------------------------------------------------------------------

function settingsBytes(): string | null {
	try {
		return fs.readFileSync(SETTINGS, 'utf-8');
	} catch {
		return null;
	}
}
function remoteHostsInSettings(): unknown {
	const text = settingsBytes();
	if (text === null) return null;
	try {
		return (JSON.parse(text) as Record<string, unknown>)[REMOTE_HOSTS_KEY] ?? null;
	} catch {
		return null;
	}
}
function writable(file: string): boolean {
	try {
		fs.accessSync(file, fs.constants.W_OK);
		return true;
	} catch {
		return false;
	}
}

// --- the sheet ---------------------------------------------------------------------------------

interface SheetReading {
	open: boolean;
	value: string | null;
	errors: Array<{ text: string; id: string; tag: string; afterField: boolean }>;
	problems: number;
	describedBy: string[];
	/** The aria-describedby ids that name no element in the document. */
	missingDescribedBy: string[];
	invalid: string | null;
	addDisabled: boolean | null;
}

async function readSheet(): Promise<SheetReading> {
	return browser.execute((sheetSel: string, inputSel: string, buttonSel: string) => {
		const sheet = document.querySelector(sheetSel);
		const input = document.querySelector<HTMLInputElement>(inputSel);
		const button = document.querySelector<HTMLButtonElement>(buttonSel);
		const errors = Array.from(sheet?.querySelectorAll<HTMLElement>('[data-testid="machines-add-error"]') ?? []).map((line) => ({
			text: (line.textContent ?? '').trim(),
			id: line.id,
			tag: line.tagName,
			afterField: input ? (input.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 : false,
		}));
		const describedBy = (input?.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id !== '');
		return {
			open: !!sheet,
			value: input ? input.value : null,
			errors,
			problems: sheet?.querySelectorAll('[data-testid="machines-add-problem"]').length ?? 0,
			describedBy,
			missingDescribedBy: describedBy.filter((id) => !document.getElementById(id)),
			invalid: input?.getAttribute('aria-invalid') ?? null,
			addDisabled: button ? button.disabled : null,
		};
	}, SHEET, ADD_INPUT, ADD_BUTTON);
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

/** A plain Enter on Other host: keydown, key Enter, keyCode 13, not composing, not a repeat. */
async function pressEnterInField(): Promise<boolean> {
	return browser.execute((sel: string) => {
		const input = document.querySelector<HTMLInputElement>(sel);
		if (!input) return false;
		const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, isComposing: false, repeat: false, bubbles: true, cancelable: true };
		input.dispatchEvent(new KeyboardEvent('keydown', init as KeyboardEventInit));
		input.dispatchEvent(new KeyboardEvent('keyup', init as KeyboardEventInit));
		return true;
	}, ADD_INPUT);
}

async function pressAdd(): Promise<boolean> {
	return browser.execute((sel: string) => {
		const button = document.querySelector<HTMLButtonElement>(sel);
		if (!button || button.disabled) return false;
		button.click();
		return true;
	}, ADD_BUTTON);
}

async function pressDone(): Promise<boolean> {
	return browser.execute((sel: string) => {
		const done = document.querySelector<HTMLButtonElement>(`${sel} [data-testid="machines-done"]`);
		if (!done) return false;
		done.click();
		return true;
	}, SHEET);
}

/** The answered `agents_set_remote_hosts` calls so far. */
async function saves(): Promise<CapturedIpc[]> {
	return (await readCapturedIpc()).filter((c) => c.cmd === SAVE_COMMAND && c.done === true);
}

// --- the run -------------------------------------------------------------------------------------

describe('Issue #1040 gate: a failed save of an added host keeps the Other host text and says so in one line', function () {
	this.timeout(240_000);
	let originalMode: number | null = null;
	let originalBytes: string | null = null;
	let failedShown = false;
	let stopped = false;

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await installGateRecorder();
		await setIpcCapture([SAVE_COMMAND]);
		fact('setup', 'the app is up', { settings: SETTINGS });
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
		if (originalMode !== null) {
			try {
				fs.chmodSync(SETTINGS, originalMode);
			} catch (err) {
				report(REPORT, { gate: 'teardown', item: 'the mode of settings.json could not be put back', error: String(err) });
			}
		}
		await restoreGateRecorder().catch(() => undefined);
		report(REPORT, { gate: 'teardown', fails, stopped });
	});

	it('G0: settings.json is there, is JSON, and does not hold the host yet', () => {
		if (SETTINGS === '') environment('G0', 'VELLIS_GATE_ISSUE1040_SETTINGS (or XDG_CONFIG_HOME) is not set: run through run-gate-spec.sh issue1040');
		originalBytes = settingsBytes();
		if (originalBytes === null) environment('G0', 'settings.json is not there (run-gate-spec.sh issue1040 seeds it)', { settings: SETTINGS });
		originalMode = fs.statSync(SETTINGS).mode & 0o777;
		const hosts = remoteHostsInSettings();
		fact('G0', 'settings.json before', { mode: originalMode.toString(8), [REMOTE_HOSTS_KEY]: hosts });
		if (!Array.isArray(hosts)) environment('G0', `settings.json has no ${REMOTE_HOSTS_KEY} array`, { hosts });
		if (hosts.includes(HOST)) environment('G0', 'settings.json already holds the host (not a fresh home)', { hosts });
	});

	it('G1: settings.json read-only → Enter in Other host: the text stays and one line says the save failed', async () => {
		if (originalMode === null || originalBytes === null) throw new Error('environment: G0 did not pass');
		fs.chmodSync(SETTINGS, 0o444);
		if (writable(SETTINGS)) environment('G1', 'this user can still write a 0444 settings.json (root?): the save would not fail', { mode: '444' });
		fact('G1', 'settings.json made read-only', { mode: (fs.statSync(SETTINGS).mode & 0o777).toString(8) });

		await emitMenu(MENU_SSH_MACHINES_EVENT);
		const opened = await waitFor(readSheet, (s) => s.open && s.value !== null, 20_000);
		if (!opened.ok) environment('G1', 'File ▸ SSH Machines…’s event did not open the sheet with its Other host field', { sheet: opened.value });
		await clearCapturedIpc();

		if (!(await typeIntoField(HOST))) environment('G1', 'the Other host field went away before typing');
		const typed = await waitFor(readSheet, (s) => s.value === HOST && s.addDisabled === false, 5_000);
		if (!typed.ok) environment('G1', 'the typed host is not in the field, or Add is not enabled for it', { sheet: typed.value });
		await pressEnterInField();

		const answered = await waitFor(saves, (list) => list.length >= 1, 15_000);
		const save = answered.value[0];
		fact('G1', 'agents_set_remote_hosts after the Enter', { calls: answered.value });
		if (!save) environment('G1', 'the Enter did not reach agents_set_remote_hosts (no answered call)');
		if (save.ok || !String(save.body ?? '').includes(WRITE_FAILED)) {
			environment('G1', `agents_set_remote_hosts did not fail with "${WRITE_FAILED}" (the read-only settings.json did not make it fail)`, { save });
		}
		judge('G1', 'the page saved the list with the added host', JSON.stringify((save.args as { hosts?: unknown } | null)?.hosts ?? null) === JSON.stringify([HOST]), {
			args: save.args,
		});

		const shown = await waitFor(readSheet, (s) => s.errors.length > 0, 5_000);
		const s = shown.value;
		judge('G1', 'the text stays in the Other host field', s.value === HOST, { value: s.value });
		judge('G1', 'one machines-add-error line is shown', s.errors.length === 1, { errors: s.errors });
		const line = s.errors[0];
		judge('G1', `its words hold "${WRITE_FAILED}" (the command's error)`, !!line && line.text.includes(WRITE_FAILED), { text: line?.text ?? null });
		judge('G1', 'it comes after the field and is a <p>', !!line && line.afterField && line.tag === 'P', { line });
		judge('G1', "the field's aria-describedby names it", !!line && line.id !== '' && s.describedBy.includes(line.id), { describedBy: s.describedBy, id: line?.id ?? null });
		judge('G1', 'aria-invalid is not "true" (that is #1038’s, for a text that cannot be added)', s.invalid !== 'true', { invalid: s.invalid });
		judge('G1', "#1038's reason line is not shown", s.problems === 0, { problems: s.problems });
		judge('G1', 'settings.json is byte for byte as it was', settingsBytes() === originalBytes);
		fact('G1', 'screenshot', { file: await shot('issue1040-g1-failed').catch((e) => String(e)) });
		await browser.pause(1_500);
		const later = await readSheet();
		judge('G1', 'a moment later (the list was read again) the text and the line are still there', later.value === HOST && later.errors.length === 1, { sheet: later });
		failedShown = s.value === HOST && s.errors.length === 1;
	});

	it('G2: changing the text takes the line away', async () => {
		if (!failedShown) throw new Error('G1 did not show the failure');
		await typeIntoField(OTHER_HOST);
		const gone = await waitFor(readSheet, (s) => s.errors.length === 0, 3_000);
		judge('G2', 'another host in the field: no machines-add-error line', gone.ok, { sheet: gone.value });
		judge('G2', 'aria-describedby names no missing element', gone.value.missingDescribedBy.length === 0, {
			describedBy: gone.value.describedBy,
			missing: gone.value.missingDescribedBy,
		});
		await typeIntoField(HOST);
		const back = await waitFor(readSheet, (s) => s.value === HOST, 3_000);
		fact('G2', 'the host typed again (whether the old line shows again is not judged)', { sheet: back.value });
	});

	it('G3: the mode put back → Add: the field empties, the line goes, settings.json holds the host', async () => {
		if (!failedShown) throw new Error('G1 did not show the failure');
		fs.chmodSync(SETTINGS, originalMode!);
		fact('G3', 'the mode of settings.json put back', { mode: (fs.statSync(SETTINGS).mode & 0o777).toString(8) });
		const before = (await saves()).length;
		judge('G3', 'Add is enabled and pressed', await pressAdd());
		const answered = await waitFor(saves, (list) => list.length > before, 15_000);
		const save = answered.value[before];
		fact('G3', 'agents_set_remote_hosts after Add', { save });
		judge('G3', 'agents_set_remote_hosts answered ok', !!save && save.ok, { save });

		const emptied = await waitFor(readSheet, (s) => s.value === '', 5_000);
		judge('G3', 'the Other host field is empty after the save', emptied.ok, { value: emptied.value.value });
		judge('G3', 'no machines-add-error line', emptied.value.errors.length === 0, { errors: emptied.value.errors });
		const hosts = remoteHostsInSettings();
		judge('G3', `settings.json's ${REMOTE_HOSTS_KEY} holds the host`, Array.isArray(hosts) && hosts.includes(HOST), { hosts });
		fact('G3', 'screenshot', { file: await shot('issue1040-g3-saved').catch((e) => String(e)) });
		judge('G3', 'Done is pressed', await pressDone());
		judge('G3', 'Done closes the sheet', (await waitFor(readSheet, (s) => !s.open, 5_000)).ok);
	});

	it('verdict: every judgement passed', function () {
		if (stopped) {
			fact('verdict', 'stopped as environment (see the environment lines)', { fails });
			throw new Error('issue1040 gate: stopped as environment');
		}
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`issue1040 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
