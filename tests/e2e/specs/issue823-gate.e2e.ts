import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
	clickExplorerRow,
	emitMenu,
	installGateRecorder,
	readGateRecord,
	report,
	restoreGateRecorder,
	waitForAppMounted,
	waitForExplorerRow,
} from '../gate-helpers';

/**
 * Issue #823 — the device gate (AC4): the fields left over from 要件74 事後確認 (18)(22) also turn off macOS's
 * automatic capitalisation and correction (`autocapitalize="off"`, `autocorrect="off"`).
 *
 * What the gate judges (each judgement = one JSON line in `$VELLIS_GATE_SHOTS/issue823-report.jsonl`, `pass`
 * true / false; a line without `pass` is a fact; `gate: "environment"` = the environment stopped that part, not
 * the product):
 *  - F1  Find in Folder (`menu_find_in_folder`): the three fields — the query (`find-in-folder-input`), files to
 *        include (`find-in-folder-include`) and files to exclude (`find-in-folder-exclude`) — read in the real
 *        WKWebView's DOM: `autocapitalize` and `autocorrect` are "off"; `spellcheck="false"` and
 *        `autocomplete="off"` are still there
 *  - F2  real keys (scripts/gate-device/realinput.swift `text`, the pid route, pinned to the pid of the build under
 *        test) type TYPED (lower case; a word after a full stop; `teh` followed by a space, a word the system's
 *        correction would change) into each of the three fields: the field's value is exactly TYPED (nothing
 *        capitalised, nothing corrected)
 *  - I1  the AI instruction dialog (InstructionDialog, drawn only when `ai_marks` is on): its textarea
 *        (`#instr-textarea`) has `autocapitalize="off"` and `autocorrect="off"` in the DOM
 *  - I2  real keys type TYPED into that textarea: its value is exactly TYPED
 *  - C   control (a fact, not a judgement): before the gates, TYPED is typed the same way into an <input type=text>
 *        and a <textarea> the spec adds to the page WITHOUT the two attributes, and removed afterwards. Whether the
 *        system changed their text (`control_changed`) is in every F2 / I2 row: when it did not, macOS did not
 *        capitalise / correct in this environment at all, so F2 / I2 cannot tell the attributes' effect (F1 / I1
 *        still do) — the row says so in `note`. The macOS settings `NSAutomaticCapitalizationEnabled` /
 *        `NSAutomaticSpellingCorrectionEnabled` (global domain, read only) and the input source are facts too.
 *  - the last `it` fails when any judgement failed, any part was stopped by the environment, or F1 / F2 / I1 / I2
 *    was never judged, so the wdio exit status is the verdict — an environment stop is never green.
 *
 * How the dialog is reached: `ai_marks` is a `kind=dev` flag with `default_dev = true`
 * (src-tauri/src/features/mod.rs), so a webdriver build WITH `dev-features` on the dev channel (no VELLIS_CHANNEL
 * at build time) has it on — no setting in the throwaway home can turn it on otherwise (VELLIS_FLAGS only adds
 * `kind=dev` flags on the dev channel, and the build without `dev-features` keeps every dev flag off). The dialog
 * opens from the toolbar's Add Instruction with a range selected in the rendered document. A Markdown file under
 * the 2 MiB edit limit opens in the editing face (ProseMirror), whose DOM has no `data-vellis-node-id`, so the
 * selection cannot be anchored there; `huge.md` (about 2.5 MB, over MARKDOWN_EDIT_LIMIT_BYTES) opens in the
 * read-only rendering that has them (要件#74 契約18). The dialog is closed with its Cancel — nothing is submitted,
 * so no mark is written. `alert` is recorded, not shown (installGateRecorder).
 *
 * Real keys: only when the screen is not locked (CGSSessionScreenIsLocked), VELLIS_GATE_REALINPUT is set and
 * trusted for Accessibility, the user is not at the keyboard / mouse (HID idle) and the test app is frontmost with
 * a focused window (the spec raises the test app's OWN window by AX, never another application). The pid route
 * attaches each character to its key event, so the user's input source does not matter. Otherwise F2 / I2 are
 * `environment` rows (F1 / I1, DOM only, still run).
 *
 * Fixtures (run-gate-spec.sh `issue823`): notes.md (a few lines), huge.md (about 2.5 MB of Markdown).
 *
 * Build and run (from the repository root; the binary is a copy outside src-tauri/target, not named `vellis` — lib.sh):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate823
 *   xcrun swiftc -O scripts/gate-device/axtool.swift    -o <out>/axtool
 *   xcrun swiftc -O scripts/gate-device/realinput.swift -o <out>/realinput     # Accessibility for this terminal
 *   export VELLIS_GATE_BIN=<out>/vellis-gate823 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out> VELLIS_GATE_REALINPUT=<out>/realinput
 *   scripts/gate-device/run-gate-spec.sh issue823
 *   rm -f ~/Library/Preferences/vellis-gate823.plist     # the unbundled binary's AppKit defaults (lib.sh)
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Not run on a device when written
 * (2026-12-10): the red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const REPORT = 'issue823-report.jsonl';

const fileOf = (rel: string) => path.join(root, rel);
const uriOf = (rel: string) => `file://${fileOf(rel).split(path.sep).join('/')}`;
const pause = (ms: number) => browser.pause(ms);

/**
 * What the real keys type: all lower case, a sentence start (the first word), a word after ". " (where automatic
 * capitalisation acts) and `teh` followed by a space (where automatic correction acts). ASCII only (realinput text).
 */
const TYPED = 'abc def. ghi teh jkl';

const FIF_FIELDS: Array<{ testid: string; label: string }> = [
	{ testid: 'find-in-folder-input', label: 'the query field' },
	{ testid: 'find-in-folder-include', label: 'files to include' },
	{ testid: 'find-in-folder-exclude', label: 'files to exclude' },
];
const FIF_DETAILS_TOGGLE = '[data-testid="find-in-folder-toggle-details"]';
const INSTR_TEXTAREA = '#instr-textarea';
const CONTROL_INPUT = 'issue823-control-input';
const CONTROL_TEXTAREA = 'issue823-control-textarea';
const TOO_LARGE = '[data-testid="markdown-too-large-notice"]';
/** The words of the product (src/components/Viewer.svelte toolbar, InstructionDialog.svelte). */
const ADD_INSTRUCTION = 'Add Instruction';
const DIALOG_CANCEL = 'Cancel (Esc)';

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
const judged = new Set<string>();
const REQUIRED = ['F1', 'F2', 'I1', 'I2'];

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	judged.add(gate);
	report(REPORT, { gate, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}
/** The environment, not the product, stopped `gate` (one row, no `pass`); the caller goes on with the next part. */
function blocked(gate: string, reason: string, extra: Record<string, unknown> = {}): void {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, reason, ...extra });
}

// --- the tools (pid-pinned child processes, as req76) -------------------------------------------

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

/** A global-domain default, read only (`defaults read -g <key>`); `unset` when the key is not there (the system default). */
function globalDefault(key: string): string {
	try {
		return execFileSync('defaults', ['read', '-g', key], { encoding: 'utf8', timeout: 10_000 }).trim();
	} catch {
		return 'unset';
	}
}

/** Why real keys cannot be sent in this run (null = they can), decided once in `before`. */
let realInputBlocked: string | null = null;
let pid = 0;
let lastOwnInput = 0;

function realInputReason(): string | null {
	if (!realinput) return 'VELLIS_GATE_REALINPUT is not set (build realinput.swift)';
	try {
		const t = ri(['trusted'])[0];
		if (t?.trusted !== true) return 'realinput is not trusted for Accessibility (System Settings ▸ Privacy & Security ▸ Accessibility for this terminal)';
	} catch (e) {
		return `realinput trusted failed: ${String(e)}`;
	}
	return null;
}

interface FrontInfo {
	ok: boolean;
	frontmost: boolean;
	focused_window: { title: string } | null;
}

/** The test app frontmost with a focused window: its OWN window raised by AX if needed. Null = ok, else the reason. */
async function ensureFront(): Promise<string | null> {
	try {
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
		return f.ok ? null : `the test app could not be made frontmost with a focused window (${JSON.stringify(f)})`;
	} catch (e) {
		return `realinput / axtool failed while bringing the test app to the front: ${String(e)}`;
	}
}

/** The user at the keyboard or the mouse (HID idle short while our own last input is old)? Null = no. */
function userActive(): string | null {
	let idle = Number.POSITIVE_INFINITY;
	try {
		idle = Number(ri(['idle'])[0]?.idle_seconds ?? Number.POSITIVE_INFINITY);
	} catch {
		return null;
	}
	if (idle < 2 && Date.now() - lastOwnInput > 4_000) return `the user was at the keyboard or the mouse (HID idle ${idle.toFixed(1)} s); no real key was sent`;
	return null;
}

// --- the page ----------------------------------------------------------------------------------

async function exists(sel: string): Promise<boolean> {
	return browser.execute((s) => document.querySelector(s) !== null, sel);
}
async function waitFor(sel: string, timeout = 10_000): Promise<boolean> {
	return browser
		.waitUntil(async () => exists(sel), { timeout })
		.then(() => true)
		.catch(() => false);
}

interface FieldAttrs {
	found: boolean;
	tag: string | null;
	type: string | null;
	autocapitalize: string | null;
	autocorrect: string | null;
	spellcheck: string | null;
	autocomplete: string | null;
}
async function attrsOf(sel: string): Promise<FieldAttrs> {
	return browser.execute((s) => {
		const el = document.querySelector(s);
		return {
			found: el !== null,
			tag: el?.tagName ?? null,
			type: el?.getAttribute('type') ?? null,
			autocapitalize: el?.getAttribute('autocapitalize') ?? null,
			autocorrect: el?.getAttribute('autocorrect') ?? null,
			spellcheck: el?.getAttribute('spellcheck') ?? null,
			autocomplete: el?.getAttribute('autocomplete') ?? null,
		};
	}, sel);
}

/** Empty the field (as the user clearing it: value + an `input` event) and focus it. Returns whether it holds the focus. */
async function clearAndFocus(sel: string): Promise<{ focused: boolean; value: string | null }> {
	return browser.execute((s) => {
		const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(s);
		if (!el) return { focused: false, value: null };
		el.value = '';
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.focus();
		return { focused: document.activeElement === el, value: el.value };
	}, sel);
}
async function valueOf(sel: string): Promise<{ value: string | null; focused: boolean }> {
	return browser.execute((s) => {
		const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(s);
		return { value: el ? el.value : null, focused: el !== null && document.activeElement === el };
	}, sel);
}

/**
 * Type TYPED with real keys into the field `sel` and read its value back. Returns the value, or null when the
 * environment stopped it (one `environment` row for `gate` is written then).
 */
async function realType(gate: string, sel: string, what: string): Promise<{ value: string; facts: unknown } | null> {
	if (realInputBlocked) {
		blocked(gate, `${what}: no real keys in this run — ${realInputBlocked}`);
		return null;
	}
	if (screenLocked()) {
		blocked(gate, `${what}: the screen is locked (CGSSessionScreenIsLocked); real keys do not reach the app while locked`);
		return null;
	}
	const active = userActive();
	if (active) {
		blocked(gate, `${what}: ${active}`);
		return null;
	}
	const front = await ensureFront();
	if (front) {
		blocked(gate, `${what}: ${front}`);
		return null;
	}
	const prep = await clearAndFocus(sel);
	if (!prep.focused || prep.value !== '') {
		blocked(gate, `${what}: the field could not be emptied and focused before typing`, { prep });
		return null;
	}
	let facts: unknown;
	try {
		facts = ri(['text', String(pid), TYPED])[0];
	} catch (e) {
		blocked(gate, `${what}: realinput refused the keys: ${String(e)}`);
		return null;
	}
	lastOwnInput = Date.now();
	// The system's text checking (capitalisation after ". ", the correction of "teh ") runs after the insertion.
	await pause(1_500);
	const after = await valueOf(sel);
	if (after.value === null) {
		blocked(gate, `${what}: the field left the DOM while typing`, { facts });
		return null;
	}
	if (after.value === '') {
		blocked(gate, `${what}: the real keys did not reach the field (its value is still empty)`, { facts, focused_after: after.focused });
		return null;
	}
	return { value: after.value, facts };
}

/** The control's outcome (gate C): whether the system changed the text of a field WITHOUT the two attributes. */
const control: { input: string | null; textarea: string | null } = { input: null, textarea: null };
function controlFacts(kind: 'input' | 'textarea'): Record<string, unknown> {
	const v = control[kind];
	const changed = v === null ? null : v !== TYPED;
	return {
		control_value: v,
		control_changed: changed,
		note:
			changed === true
				? `the system changed the control <${kind}> (no attributes), so an unchanged value here is the attributes' effect`
				: changed === false
					? `the system did not change the control <${kind}> (no attributes) either: in this environment the typed value cannot tell the attributes' effect (the DOM attributes are judged in F1 / I1)`
					: `the control <${kind}> was not typed (the environment stopped it)`,
	};
}

async function addControls(): Promise<void> {
	await browser.execute(
		(idIn, idTa) => {
			for (const id of [idIn, idTa]) document.getElementById(id)?.remove();
			const style = 'position:fixed;left:8px;z-index:2147483647;width:280px;font-size:14px;';
			const input = document.createElement('input');
			input.type = 'text';
			input.id = idIn;
			input.setAttribute('style', `${style}top:8px;`);
			const ta = document.createElement('textarea');
			ta.id = idTa;
			ta.rows = 2;
			ta.setAttribute('style', `${style}top:40px;`);
			document.body.append(input, ta);
		},
		CONTROL_INPUT,
		CONTROL_TEXTAREA,
	);
}
async function removeControls(): Promise<void> {
	await browser.execute(
		(idIn, idTa) => {
			for (const id of [idIn, idTa]) document.getElementById(id)?.remove();
		},
		CONTROL_INPUT,
		CONTROL_TEXTAREA,
	);
}

async function openFindInFolder(): Promise<boolean> {
	if (!(await exists('[data-testid="find-in-folder-input"]'))) await emitMenu('menu_find_in_folder');
	if (!(await waitFor('[data-testid="find-in-folder-input"]'))) return false;
	// The include / exclude fields are in the DOM only while the search details are open (要件#65 契約13; open by default).
	if (!(await exists('[data-testid="find-in-folder-include"]'))) {
		await browser.execute((s) => document.querySelector<HTMLElement>(s)?.click(), FIF_DETAILS_TOGGLE);
	}
	return waitFor('[data-testid="find-in-folder-exclude"]');
}

/** Open huge.md (read-only rendering), select a word of its first paragraph and press Add Instruction. */
async function openInstructionDialog(): Promise<{ ok: true } | { ok: false; reason: string; extra?: Record<string, unknown> }> {
	await clickExplorerRow(uriOf('huge.md'));
	const rendered = await browser
		.waitUntil(
			async () =>
				browser.execute(() =>
					Array.from(document.querySelectorAll('article.viewer [data-vellis-node-id]')).some((el) => (el.textContent ?? '').includes('quick brown fox')),
				),
			{ timeout: 90_000 },
		)
		.then(() => true)
		.catch(() => false);
	if (!rendered) return { ok: false, reason: 'huge.md never showed its read-only rendering (no data-vellis-node-id paragraph)', extra: { too_large_notice: await exists(TOO_LARGE) } };
	const hasButton = await browser.execute(
		(label) => Array.from(document.querySelectorAll('article.viewer .viewer-toolbar button')).some((b) => (b.textContent ?? '').trim() === label),
		ADD_INSTRUCTION,
	);
	if (!hasButton) return { ok: false, reason: 'no Add Instruction on the toolbar: ai_marks is off in this build (build with -f webdriver,dev-features, without VELLIS_CHANNEL)' };
	const before = (await readGateRecord()).dialogs.length;
	const pressed = await browser.execute((label) => {
		const scope = Array.from(document.querySelectorAll('article.viewer [data-vellis-node-id]')).find((el) => (el.textContent ?? '').includes('quick brown fox'));
		if (!scope) return { ok: false, why: 'no paragraph' };
		const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
		let node: Text | null = null;
		while (walker.nextNode()) {
			const t = walker.currentNode as Text;
			if (t.data.includes('quick brown fox')) {
				node = t;
				break;
			}
		}
		if (!node) return { ok: false, why: 'no text node' };
		const at = node.data.indexOf('quick');
		const sel = window.getSelection();
		if (!sel) return { ok: false, why: 'no selection object' };
		sel.removeAllRanges();
		const range = document.createRange();
		range.setStart(node, at);
		range.setEnd(node, at + 'quick brown'.length);
		sel.addRange(range);
		const button = Array.from(document.querySelectorAll<HTMLButtonElement>('article.viewer .viewer-toolbar button')).find((b) => (b.textContent ?? '').trim() === label);
		if (!button) return { ok: false, why: 'no button' };
		button.click();
		return { ok: true, why: '', selected: sel.toString() };
	}, ADD_INSTRUCTION);
	if (!pressed.ok) return { ok: false, reason: `Add Instruction could not be pressed with a selection: ${pressed.why}` };
	if (!(await waitFor(INSTR_TEXTAREA, 15_000))) {
		const alerts = (await readGateRecord()).dialogs.slice(before);
		return { ok: false, reason: 'the instruction dialog did not open after Add Instruction', extra: { pressed, alerts } };
	}
	return { ok: true };
}

async function cancelInstructionDialog(): Promise<boolean> {
	await browser.execute((label) => {
		const b = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] footer button')).find((x) => (x.textContent ?? '').trim() === label);
		b?.click();
	}, DIALOG_CANCEL);
	return browser
		.waitUntil(async () => !(await exists(INSTR_TEXTAREA)), { timeout: 5_000 })
		.then(() => true)
		.catch(() => false);
}

// --- the gates ---------------------------------------------------------------------------------

describe('Issue #823 gate: Find in Folder and the AI instruction dialog turn off automatic capitalisation and correction', function () {
	this.timeout(600_000);

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await installGateRecorder();
		pid = appPid();
		realInputBlocked = realInputReason();
		let inputSource: unknown = null;
		if (!realInputBlocked) {
			try {
				inputSource = ri(['inputsource', 'get'])[0] ?? null;
			} catch (e) {
				inputSource = `unreadable: ${String(e)}`;
			}
		}
		fact('setup', 'the app is up with the fixtures', {
			root,
			pid,
			real_input: realInputBlocked ?? 'available',
			screen_locked: screenLocked(),
			NSAutomaticCapitalizationEnabled: globalDefault('NSAutomaticCapitalizationEnabled'),
			NSAutomaticSpellingCorrectionEnabled: globalDefault('NSAutomaticSpellingCorrectionEnabled'),
			NSAutomaticPeriodSubstitutionEnabled: globalDefault('NSAutomaticPeriodSubstitutionEnabled'),
			input_source: inputSource,
			typed: TYPED,
		});
		await waitForExplorerRow(uriOf('huge.md'), { timeout: 30_000 });
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
	});
	after(async function () {
		if (!DEVICE) return;
		await removeControls().catch(() => undefined);
		report(REPORT, { gate: 'teardown', fails, environments });
		await restoreGateRecorder().catch(() => undefined);
	});

	it('C: control — real keys into an <input type=text> and a <textarea> WITHOUT the attributes (what the system does here)', async () => {
		await addControls();
		for (const kind of ['input', 'textarea'] as const) {
			const sel = `#${kind === 'input' ? CONTROL_INPUT : CONTROL_TEXTAREA}`;
			const typed = await realType('C', sel, `the control <${kind}>`);
			control[kind] = typed?.value ?? null;
			fact('C', `control <${kind}> (no autocapitalize / autocorrect): typed ${JSON.stringify(TYPED)}, value ${JSON.stringify(typed?.value ?? null)}`, {
				value: typed?.value ?? null,
				changed: typed ? typed.value !== TYPED : null,
				facts: typed?.facts ?? null,
			});
		}
		await removeControls();
	});

	it('I1 / I2: the AI instruction dialog — the textarea has autocapitalize="off" / autocorrect="off" and keeps real lower-case keys as typed', async () => {
		const opened = await openInstructionDialog();
		if (!opened.ok) {
			blocked('I1', opened.reason, opened.extra ?? {});
			blocked('I2', `not typed: ${opened.reason}`);
			return;
		}
		const a = await attrsOf(INSTR_TEXTAREA);
		judge('I1', 'the instruction textarea (#instr-textarea) has autocapitalize="off" and autocorrect="off" in the DOM', a.found && a.tag === 'TEXTAREA' && a.autocapitalize === 'off' && a.autocorrect === 'off', { attrs: a });
		const typed = await realType('I2', INSTR_TEXTAREA, 'the instruction textarea');
		if (typed) {
			judge('I2', `real keys ${JSON.stringify(TYPED)} into the instruction textarea: the value is exactly as typed (nothing capitalised or corrected)`, typed.value === TYPED, {
				value: typed.value,
				facts: typed.facts,
				...controlFacts('textarea'),
			});
		}
		fact('I', 'the dialog closed with Cancel (nothing submitted)', { closed: await cancelInstructionDialog() });
	});

	it('F1 / F2: Find in Folder — the three fields have autocapitalize="off" / autocorrect="off" (spellcheck / autocomplete kept) and keep real lower-case keys as typed', async () => {
		if (!(await openFindInFolder())) {
			blocked('F1', 'the Find in Folder panel did not open with its three fields (menu_find_in_folder)');
			blocked('F2', 'not typed: the Find in Folder panel did not open');
			return;
		}
		for (const f of FIF_FIELDS) {
			const a = await attrsOf(`[data-testid="${f.testid}"]`);
			judge('F1', `${f.label} (${f.testid}) has autocapitalize="off" and autocorrect="off" in the DOM`, a.found && a.autocapitalize === 'off' && a.autocorrect === 'off', { attrs: a });
			judge('F1', `${f.label} (${f.testid}) keeps spellcheck="false" and autocomplete="off"`, a.found && a.spellcheck === 'false' && a.autocomplete === 'off', { attrs: a });
		}
		for (const f of FIF_FIELDS) {
			const sel = `[data-testid="${f.testid}"]`;
			const typed = await realType('F2', sel, f.label);
			if (typed) {
				judge('F2', `real keys ${JSON.stringify(TYPED)} into ${f.label} (${f.testid}): the value is exactly as typed (nothing capitalised or corrected)`, typed.value === TYPED, {
					value: typed.value,
					facts: typed.facts,
					...controlFacts('input'),
				});
			}
			// Leave the field empty again (the query field searches; include / exclude narrow the next search).
			await clearAndFocus(sel).catch(() => undefined);
		}
	});

	it('verdict: every judgement passed, nothing was stopped by the environment, every gate was judged', () => {
		const missing = REQUIRED.filter((g) => !judged.has(g));
		fact('verdict', fails.length === 0 && environments.length === 0 && missing.length === 0 ? 'all judgements passed' : 'not green', { fails, environments, never_judged: missing });
		const lines = [...fails.map((f) => `failed ${f}`), ...environments.map((e) => `environment ${e}`), ...missing.map((g) => `never judged ${g}`)];
		if (lines.length > 0) throw new Error(`issue823 gate: not green:\n${lines.join('\n')}`);
	});
});
