import { browser } from '@wdio/globals';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	chooseNewTerminalSession,
	clickExplorerRow,
	emitEvent,
	emitMenu,
	installGateRecorder,
	MD_FACE,
	mdFaceText,
	readGateRecord,
	report,
	restoreGateRecorder,
	setIpcBlock,
	shot,
	UNSAVED_BADGE,
	waitForAppMounted,
	waitForExplorerRow,
} from '../gate-helpers';

/**
 * Issue #1034 — the Escape that cancels a conversion (WebKit sends it after the compositionend, isComposing false,
 * keyCode 229) must not close the receiver it was pressed in; an ordinary Escape (keyCode 27) still closes it. The fix
 * (commit 42aa8206) put the shared isImeKey (src/lib/ime-key.ts) in front of each receiver's Escape. This gate checks it
 * on a webdriver build, with no real input: in the real WKWebView, each receiver is opened the way its menu opens it, a
 * text is put in its field (value + an `input` event), then two keydowns are dispatched on that field:
 *
 *   1. `new KeyboardEvent('keydown', { key: 'Escape', isComposing: false, bubbles: true, cancelable: true })` with
 *      keyCode / which defined as 229 (Object.defineProperty: WebKit's init does not take them) — the shape of the
 *      Escape that cancels a conversion → judged: the receiver is still open, the field holds the text, the focus is
 *      still in the field, the event's defaultPrevented is false (left to the IME)
 *   2. the same keydown with keyCode / which 27 — the ordinary Escape → judged: the receiver closes
 *
 * The receivers (each a gate; one JSON line per judgement in `$VELLIS_GATE_SHOTS/issue1034-report.jsonl`, `pass`
 * true / false; a line without `pass` is a fact; `environment: true` = the environment stopped that receiver, not the
 * product):
 *   F   the find bar of the Viewer (notes.md opened from the Explorer, Edit ▸ Find's event `menu_find`): Viewer.svelte's
 *       capture handler on the document; closed = no `find-bar`
 *   G   the Go To bar (Go ▸ Go to Path…'s event `menu_go_to`): +page.svelte's capture handler and GoToBar's own;
 *       closed = no `go-to-bar`
 *   L   the Link field of the Markdown editing face (notes.md, the word "gateword" selected through the DOM selection,
 *       Format ▸ Link…'s event `menu_format` with the payload `format-link`): MarkdownEditor.svelte onLinkKeydown;
 *       closed = no `link-editor`, and the document's text is as it was (Escape applies nothing). OPTIONAL: when the
 *       field does not open (the selection did not reach ProseMirror) its environment row does not stop the gate
 *   T   the terminal's search field (File ▸ New Session… `menu_new_session` ▸ Terminal: a Terminal session on the
 *       throwaway tmux server of run-gate-spec.sh, 要件111 契約7・9; then Command + F as a keydown on xterm.js's helper
 *       textarea, as the #985 gate): TerminalView.svelte onSearchKey; closed = no search field
 *   W1  the Web tab's URL field (File ▸ Open URL… `menu_open_url`: a Web tab with an EMPTY address, no child web view,
 *       nothing loaded): WebTabView.svelte onUrlKey; "closed" = the edit is given up: the field shows the current
 *       address again ('') and the focus has left it
 *   W2  the Web tab's find-in-page field (Edit ▸ Find `menu_find` with the Web tab in front): onFindKey; closed = no field
 * The Web tab's calls that could reach the network (`web_tab_create`, `web_tab_navigate`, `plugin:opener|open_url`) are
 * blocked at the fetch layer once the block is proven live (as the #985 gate); no Return is ever sent.
 * Order: T and W1 / W2 first, before any document is open (a Viewer kept mounted behind the Web tab would take Edit ▸
 * Find's event too and put its own capture handler on the document), then F, G, L on notes.md. A field is always read
 * as the first VISIBLE match of its selector (a tab kept mounted behind may hold another).
 *
 * Receivers left out (Issue #1034's other receivers, no opener a webdriver gate can drive cheaply): the Dashboard's
 * Escape (an argument-less launch: another run of the app — the `req83 launch` preparation), the Agents window's
 * rename field (a second window and a fake claude with sessions — the `req102` preparation), the AI instruction dialog
 * (the dev-features build and a marked range). Their unit tests (…issue1034.wiring.test.ts) hold them.
 *
 * The last `it` fails when any judgement failed, a REQUIRED receiver (F G T W1 W2) was stopped by the environment, or a
 * required receiver was never judged — so the wdio exit status is the verdict.
 *
 * Build and run (no screen lock; no real input, no Accessibility permission needed):
 *   pnpm tauri build --debug --no-bundle -f webdriver
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate1034
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate1034 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh issue1034
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`. axtool is only what lib.sh requires; this spec does not use
 * it.) run-gate-spec.sh `issue1034` makes a root with notes.md (the word "gateword" in it). Runs only under that script
 * (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const REPORT = 'issue1034-report.jsonl';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';

const DOC_FILE = 'notes.md';
/** A word of notes.md (run-gate-spec.sh issue1034) the Link field is opened on. */
const LINK_WORD = 'gateword';
const uriOf = (rel: string) => `file://${path.join(root, rel).split(path.sep).join('/')}`;

/** The events of the product. */
const FIND_EVENT = 'menu_find'; // src/lib/find-in-document.ts MENU_FIND_EVENT
const GO_TO_EVENT = 'menu_go_to'; // src/lib/go-to-path.ts MENU_GO_TO_EVENT
const FORMAT_EVENT = 'menu_format'; // src/editor/commands.ts MENU_FORMAT_EVENT
const FORMAT_LINK = 'format-link'; // src/editor/commands.ts FormatItemId
const OPEN_URL_EVENT = 'menu_open_url'; // src/lib/web-tab/menu.ts MENU_OPEN_URL_EVENT

const NO_NETWORK = ['web_tab_create', 'web_tab_navigate', 'plugin:opener|open_url'];

const SEL = {
	findBar: '[data-testid="find-bar"]',
	findInput: '[data-testid="find-bar"] [data-testid="find-input"]',
	findClose: '[data-testid="find-bar"] [data-testid="find-close"]',
	goToBar: '[data-testid="go-to-bar"]',
	goToInput: '[data-testid="go-to-bar"] [data-testid="go-to-input"]',
	goToClose: '[data-testid="go-to-bar"] [data-testid="go-to-close"]',
	pm: MD_FACE,
	linkEditor: '[data-testid="markdown-editor"] [data-testid="link-editor"]',
	linkUrl: '[data-testid="markdown-editor"] [data-testid="link-editor"] [data-testid="link-url"]',
	terminalHelper: '.terminal-view .xterm-helper-textarea',
	terminalSearch: '.terminal-view input[aria-label="Find in terminal"]',
	webUrl: 'input.web-url[placeholder^="Enter a URL"]',
	webFind: 'input[placeholder="Find in page"]',
} as const;

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
/** The required receivers stopped by the environment. */
const stoppedRequired: string[] = [];
/** The optional receivers stopped by the environment (do not stop the gate). */
const stoppedOptional: string[] = [];
const judged = new Set<string>();
const REQUIRED = ['F', 'G', 'T', 'W1', 'W2'] as const;

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, item, pass, ...extra });
	judged.add(gate);
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}
/** A precondition that is not the product's: this receiver stops as `environment` (the it ends). */
class EnvironmentStop extends Error {}
/** The same for an OPTIONAL receiver: its it catches it and ends without failing (the row stays in the report). */
class OptionalEnvironmentStop extends EnvironmentStop {}
function environment(gate: string, item: string, extra: Record<string, unknown> = {}, optional = false): never {
	report(REPORT, { gate, item, environment: true, optional, ...extra });
	(optional ? stoppedOptional : stoppedRequired).push(`${gate}: ${item}`);
	throw optional ? new OptionalEnvironmentStop(`environment (optional): ${gate}: ${item}`) : new EnvironmentStop(`environment: ${gate}: ${item}`);
}

async function until(read: () => Promise<boolean>, timeout: number, every = 150): Promise<boolean> {
	const deadline = Date.now() + timeout;
	let ok = await read();
	while (!ok && Date.now() < deadline) {
		await browser.pause(every);
		ok = await read();
	}
	return ok;
}

// --- the page: the first VISIBLE match of a selector (a tab kept mounted behind may hold another) ---------------

interface FieldReading {
	/** A visible element matches the receiver's selector (the bar, the editor, or the field itself). */
	shown: boolean;
	/** The visible field's value; null = no visible field. */
	value: string | null;
	/** The focus is in that field. */
	focused: boolean;
}

async function readField(container: string, field: string): Promise<FieldReading> {
	return browser.execute(
		(cSel: string, fSel: string) => {
			const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0;
			const shown = Array.from(document.querySelectorAll(cSel)).some(visible);
			const input = Array.from(document.querySelectorAll<HTMLInputElement>(fSel)).find(visible) ?? null;
			return { shown, value: input ? input.value : null, focused: !!input && document.activeElement === input };
		},
		container,
		field,
	);
}

/** Put `text` in the visible field the way the page sees typing: focus, the value, then an `input` event. */
async function typeInto(field: string, text: string): Promise<boolean> {
	return browser.execute(
		(sel: string, v: string) => {
			const input = Array.from(document.querySelectorAll<HTMLInputElement>(sel)).find((el) => el.getClientRects().length > 0);
			if (!input) return false;
			input.focus();
			input.value = v;
			input.dispatchEvent(new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText', isComposing: false }));
			return true;
		},
		field,
		text,
	);
}

interface Dispatched {
	/** A visible field was there to dispatch on. */
	sent: boolean;
	/** dispatchEvent's answer (false = a listener called preventDefault). */
	notCanceled: boolean | null;
	defaultPrevented: boolean | null;
	/** What the event carried (read back from the event object). */
	key: string | null;
	keyCode: number | null;
	which: number | null;
	isComposing: boolean | null;
}

/**
 * One Escape keydown on the visible field. keyCode 229 = the Escape that cancels a conversion (WebKit: after the
 * compositionend, isComposing false); 27 = the ordinary Escape. keyCode / which are defined on the event object (the
 * init dictionary does not set them in WebKit).
 */
async function dispatchEscape(field: string, keyCode: 229 | 27): Promise<Dispatched> {
	return browser.execute(
		(sel: string, code: number) => {
			const input = Array.from(document.querySelectorAll<HTMLInputElement>(sel)).find((el) => el.getClientRects().length > 0);
			if (!input) return { sent: false, notCanceled: null, defaultPrevented: null, key: null, keyCode: null, which: null, isComposing: null };
			const ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true, isComposing: false });
			Object.defineProperty(ev, 'keyCode', { get: () => code });
			Object.defineProperty(ev, 'which', { get: () => code });
			const notCanceled = input.dispatchEvent(ev);
			return { sent: true, notCanceled, defaultPrevented: ev.defaultPrevented, key: ev.key, keyCode: ev.keyCode, which: ev.which, isComposing: ev.isComposing };
		},
		field,
		keyCode,
	);
}

async function clickIfThere(sel: string): Promise<boolean> {
	return browser.execute((s: string) => {
		const el = Array.from(document.querySelectorAll<HTMLElement>(s)).find((e) => e.getClientRects().length > 0);
		if (!el) return false;
		el.click();
		return true;
	}, sel);
}

// --- one receiver: the two Escapes --------------------------------------------------------------------

interface Receiver {
	gate: string;
	what: string;
	/** The element whose presence = the receiver is open (a bar / the editor; for W1 the field itself). */
	container: string;
	field: string;
	text: string;
	optional?: boolean;
	/** Open after the 229 Escape: by default `shown`; W1: the edit is still going (the text kept, the focus in the field). */
	isOpen?: (r: FieldReading) => boolean;
	/** Closed after the ordinary Escape: by default not `shown`. */
	isClosed?: (r: FieldReading) => boolean;
	closedMeans: string;
}

/**
 * The 229 Escape, then the ordinary one, on a receiver already open with its field present. Every judgement of the
 * receiver is here; returns whether the receiver ended closed.
 */
async function twoEscapes(r: Receiver): Promise<boolean> {
	const isOpen = r.isOpen ?? ((x: FieldReading) => x.shown);
	const isClosed = r.isClosed ?? ((x: FieldReading) => !x.shown);

	if (!(await typeInto(r.field, r.text))) environment(r.gate, `${r.what}: the field went away before the text was put in`, {}, r.optional);
	const typed = await until(async () => (await readField(r.container, r.field)).value === r.text, 3_000);
	const before = await readField(r.container, r.field);
	if (!typed) environment(r.gate, `${r.what}: the text is not in the field after the input event`, { reading: before }, r.optional);
	if (!before.focused) environment(r.gate, `${r.what}: the focus is not in the field before the Escapes`, { reading: before }, r.optional);
	fact(r.gate, `${r.what}: open with the text in the field`, { reading: before });

	// 1. the Escape that cancels a conversion: keyCode 229, isComposing false
	const ime = await dispatchEscape(r.field, 229);
	await browser.pause(400);
	const afterIme = await readField(r.container, r.field);
	fact(r.gate, 'the keyCode 229 Escape as the page built it', { event: ime });
	if (!ime.sent) environment(r.gate, `${r.what}: no visible field to dispatch the 229 Escape on`, { reading: afterIme }, r.optional);
	if (ime.keyCode !== 229 || ime.isComposing !== false) environment(r.gate, 'the page could not build the 229 Escape (keyCode / isComposing not as asked)', { event: ime }, r.optional);
	judge(r.gate, `${r.what}: the keyCode 229 Escape (isComposing false) leaves it open`, isOpen(afterIme), { reading: afterIme });
	judge(r.gate, `${r.what}: the field still holds the text after it`, afterIme.value === r.text, { value: afterIme.value, expected: r.text });
	judge(r.gate, `${r.what}: the focus is still in the field after it`, afterIme.focused, { reading: afterIme });
	judge(r.gate, `${r.what}: the 229 Escape is not defaultPrevented (left to the IME)`, ime.defaultPrevented === false && ime.notCanceled === true, { event: ime });
	fact(r.gate, 'screenshot after the 229 Escape', { file: await shot(`issue1034-${r.gate.toLowerCase()}-after-229`).catch((e) => String(e)) });

	// 2. the ordinary Escape: keyCode 27
	const plain = await dispatchEscape(r.field, 27);
	const closed = await until(async () => isClosed(await readField(r.container, r.field)), 3_000);
	const afterPlain = await readField(r.container, r.field);
	fact(r.gate, 'the ordinary Escape (keyCode 27) as the page built it', { event: plain });
	if (!plain.sent) {
		judge(r.gate, `${r.what}: the field was there for the ordinary Escape (the 229 Escape did not close it)`, false, { reading: afterPlain });
		return isClosed(afterPlain);
	}
	judge(r.gate, `${r.what}: the ordinary Escape (keyCode 27) closes it — ${r.closedMeans}`, closed, { reading: afterPlain, event: plain });
	return closed;
}

// --- the document (F, L; never written) --------------------------------------------------------------

let docBytes: string | null = null;
function readDoc(): string | null {
	try {
		return fs.readFileSync(path.join(root, DOC_FILE), 'utf-8');
	} catch {
		return null;
	}
}
async function openDoc(gate: string, optional = false): Promise<void> {
	if (await browser.execute((s: string) => document.querySelector(s) !== null, SEL.pm)) return;
	try {
		await clickExplorerRow(uriOf(DOC_FILE));
	} catch (e) {
		environment(gate, `${DOC_FILE} could not be opened from the Explorer: ${String(e)}`, {}, optional);
	}
	if (!(await until(() => browser.execute((s: string) => document.querySelector(s) !== null, SEL.pm), 30_000))) {
		environment(gate, `${DOC_FILE} did not show its Markdown editing face`, {}, optional);
	}
}

/** Select LINK_WORD in the ProseMirror face through the DOM selection (ProseMirror reads selectionchange). */
async function selectLinkWord(): Promise<string> {
	return browser.execute(
		(pmSel: string, word: string) => {
			const pm = document.querySelector<HTMLElement>(pmSel);
			if (!pm) return '';
			pm.focus();
			const walker = document.createTreeWalker(pm, NodeFilter.SHOW_TEXT);
			for (let n = walker.nextNode(); n; n = walker.nextNode()) {
				const at = (n.textContent ?? '').indexOf(word);
				if (at < 0) continue;
				const range = document.createRange();
				range.setStart(n, at);
				range.setEnd(n, at + word.length);
				const sel = window.getSelection();
				sel?.removeAllRanges();
				sel?.addRange(range);
				return sel?.toString() ?? '';
			}
			return '';
		},
		SEL.pm,
		LINK_WORD,
	);
}

// --- the run -------------------------------------------------------------------------------------

describe('Issue #1034 gate: the Escape that cancels a conversion (keyCode 229, isComposing false) leaves each receiver open; an ordinary Escape closes it', function () {
	this.timeout(600_000);
	let stoppedHere = false;

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await installGateRecorder();
		// Prove the fetch-layer block is live before relying on it (as the #985 gate); it clears the block list at the end.
		await assertIpcInterceptionWorks();
		await setIpcBlock(NO_NETWORK);
		await waitForExplorerRow(uriOf(DOC_FILE), { timeout: 30_000, nudgeDir: root, nudgePrefix: 'issue1034-root' });
		docBytes = readDoc();
		fact('setup', 'the app is up', { root, doc: DOC_FILE, doc_bytes: docBytes?.length ?? null, blocked_ipc: NO_NETWORK });
	});

	afterEach(async function () {
		if (!DEVICE) return;
		const t = this.currentTest;
		if (t?.state === 'failed') {
			if (t.err instanceof EnvironmentStop || String(t.err ?? '').includes('environment:')) {
				stoppedHere = true;
			} else {
				report(REPORT, { gate: 'failed', test: t.title, error: String(t.err ?? '') });
				fails.push(`it failed: ${t.title}`);
			}
		}
		// Whatever the it left open, closed through the DOM (not judged).
		for (const sel of [SEL.findClose, SEL.goToClose]) await clickIfThere(sel).catch(() => false);
	});

	after(async function () {
		if (!DEVICE) return;
		const ipc = (await readGateRecord().catch(() => ({ ipc: [] as string[] }))).ipc;
		report(REPORT, { gate: 'teardown', fails, stopped_required: stoppedRequired, stopped_optional: stoppedOptional, network_attempts: ipc.filter((c) => NO_NETWORK.includes(c)) });
		await restoreGateRecorder().catch(() => undefined);
	});

	it('T: the terminal’s search field — the 229 Escape keeps it, the ordinary Escape closes it', async () => {
		const refusal = await chooseNewTerminalSession();
		if (refusal !== null) environment('T', refusal);
		if (!(await until(() => browser.execute((s: string) => document.querySelector(s) !== null, SEL.terminalHelper), 20_000))) {
			environment('T', 'File ▸ New Session… ▸ Terminal did not show a terminal (no xterm helper textarea)');
		}
		// Command + F reaches xterm.js's keydown on its helper textarea; xterm asks the app's custom key handler first.
		await browser.execute((s: string) => {
			const ta = document.querySelector<HTMLTextAreaElement>(s);
			ta?.focus();
			ta?.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', keyCode: 70, metaKey: true, bubbles: true, cancelable: true }));
		}, SEL.terminalHelper);
		if (!(await until(async () => (await readField(SEL.terminalSearch, SEL.terminalSearch)).value !== null, 5_000))) {
			environment('T', 'Command + F (a keydown on xterm’s helper textarea) did not open the terminal’s search bar');
		}
		await twoEscapes({ gate: 'T', what: 'the terminal’s search field', container: SEL.terminalSearch, field: SEL.terminalSearch, text: 'gate', closedMeans: 'no search field' });
	});

	it('W1 / W2: the Web tab’s URL field and its find-in-page field (no page is loaded) — the 229 Escape keeps each, the ordinary Escape closes each', async () => {
		await emitMenu(OPEN_URL_EVENT);
		if (!(await until(async () => (await readField(SEL.webUrl, SEL.webUrl)).value !== null, 10_000))) {
			environment('W1', 'File ▸ Open URL… did not show a Web tab with the URL field');
		}
		const empty = await readField(SEL.webUrl, SEL.webUrl);
		if (empty.value !== '') environment('W1', 'the Web tab’s address is not empty (the gate needs a tab with nothing loaded)', { reading: empty });
		// The edit of the address: open = the typed text stays and the focus stays; closed = the field shows the current
		// address again ('') and the focus left it (WebTabView onUrlKey: urlField = currentUrl; blur).
		await twoEscapes({
			gate: 'W1',
			what: 'the Web tab’s URL field',
			container: SEL.webUrl,
			field: SEL.webUrl,
			text: 'gate1034.invalid',
			isOpen: (x) => x.shown && x.value === 'gate1034.invalid' && x.focused,
			isClosed: (x) => x.value === '' && !x.focused,
			closedMeans: 'the edit is given up (the field shows the current, empty address and the focus left it)',
		});

		await emitMenu(FIND_EVENT);
		if (!(await until(async () => (await readField(SEL.webFind, SEL.webFind)).value !== null, 5_000))) {
			environment('W2', 'Edit ▸ Find with the Web tab in front did not open Find in page');
		}
		await twoEscapes({ gate: 'W2', what: 'the Web tab’s find-in-page field', container: SEL.webFind, field: SEL.webFind, text: 'gate', closedMeans: 'no find-in-page field' });
		const ipc = (await readGateRecord()).ipc;
		fact('W', 'calls that could reach the network were blocked (attempts counted)', { attempts: ipc.filter((c) => NO_NETWORK.includes(c)) });
	});

	it('F: the find bar (Viewer) — the 229 Escape keeps it, the ordinary Escape closes it', async () => {
		await openDoc('F');
		await emitMenu(FIND_EVENT);
		if (!(await until(async () => (await readField(SEL.findBar, SEL.findInput)).value !== null, 10_000))) {
			environment('F', 'Edit ▸ Find’s event did not open the find bar on notes.md');
		}
		await twoEscapes({ gate: 'F', what: 'the find bar', container: SEL.findBar, field: SEL.findInput, text: 'gate', closedMeans: 'no find bar' });
	});

	it('G: the Go To bar — the 229 Escape keeps it, the ordinary Escape closes it', async () => {
		await emitMenu(GO_TO_EVENT);
		if (!(await until(async () => (await readField(SEL.goToBar, SEL.goToInput)).value !== null, 10_000))) {
			environment('G', 'Go ▸ Go to Path…’s event did not open the Go To bar');
		}
		await twoEscapes({ gate: 'G', what: 'the Go To bar', container: SEL.goToBar, field: SEL.goToInput, text: 'gate1034/none.md', closedMeans: 'no Go To bar' });
	});

	it('L (optional opener): the Link field of the Markdown editing face — the 229 Escape keeps it, the ordinary Escape closes it and changes nothing', async () => {
		try {
			await linkField();
		} catch (e) {
			// The opener is optional: its environment row is in the report and the it ends without failing.
			if (e instanceof OptionalEnvironmentStop) return;
			throw e;
		}
	});

	async function linkField(): Promise<void> {
		await openDoc('L', true);
		const textBefore = await mdFaceText();
		const selected = await selectLinkWord();
		await browser.pause(400);
		if (selected !== LINK_WORD) environment('L', `the word "${LINK_WORD}" could not be selected in the face through the DOM selection`, { selected }, true);
		await emitEvent(FORMAT_EVENT, FORMAT_LINK);
		if (!(await until(async () => (await readField(SEL.linkEditor, SEL.linkUrl)).value !== null, 5_000))) {
			environment('L', 'Format ▸ Link…’s event did not open the Link field (the DOM selection may not have reached ProseMirror)', { selected }, true);
		}
		await twoEscapes({ gate: 'L', what: 'the Link field', container: SEL.linkEditor, field: SEL.linkUrl, text: 'gate1034.md', optional: true, closedMeans: 'no link editor' });
		const textAfter = await mdFaceText();
		judge('L', 'the document’s text is as it was (neither Escape applied the link)', textAfter === textBefore, { before: textBefore, after: textAfter });
		judge('L', 'the face shows no unsaved mark', !(await browser.execute((s: string) => document.querySelector(s) !== null, UNSAVED_BADGE)));
	}

	it('the document was not touched: notes.md’s bytes are as they were', () => {
		const now = readDoc();
		judge('D', `${DOC_FILE}'s bytes are as they were before the run`, docBytes !== null && now === docBytes, { before: docBytes?.length ?? null, after: now?.length ?? null });
	});

	it('verdict: every judgement passed and every required receiver was judged', function () {
		const neverJudged = REQUIRED.filter((g) => !judged.has(g) && !stoppedRequired.some((s) => s.startsWith(`${g}:`)));
		fact('verdict', fails.length === 0 ? 'no judgement failed' : `${fails.length} judgement(s) failed`, {
			fails,
			stopped_required: stoppedRequired,
			stopped_optional: stoppedOptional,
			never_judged: neverJudged,
			stopped_in_an_it: stoppedHere,
		});
		if (fails.length > 0) throw new Error(`issue1034 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
		if (stoppedRequired.length > 0) throw new Error(`issue1034 gate: stopped as environment:\n${stoppedRequired.join('\n')}`);
		if (neverJudged.length > 0) throw new Error(`issue1034 gate: required receivers never judged: ${neverJudged.join(', ')}`);
	});
});
