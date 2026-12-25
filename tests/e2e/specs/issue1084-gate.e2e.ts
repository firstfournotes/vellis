import { browser } from '@wdio/globals';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	chooseNewTerminalSession,
	clickExplorerRow,
	emitEvent,
	emitMenu,
	faceDirty,
	faceText,
	installGateRecorder,
	invokeFromPage,
	IPC_PROBE_COMMAND,
	MD_FACE,
	mdFaceText,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	revertFace,
	setIpcCapture,
	shot,
	waitForAppMounted,
	waitForExplorerRow,
	waitForFace,
} from '../gate-helpers';

/**
 * Issue #1084 — the Enter that confirms a conversion (WebKit sends it after the compositionend, isComposing false,
 * keyCode 229) must do nothing in the receiver it was pressed in; an ordinary Enter (keyCode 13) still does its work.
 * The sister of the #1034 gate (tests/e2e/specs/issue1034-gate.e2e.ts, the Escape): a webdriver build, no real input;
 * each receiver is opened the way its menu opens it, a text is put in its field, then two keydowns are dispatched there:
 *
 *   1. Enter with keyCode / which 229, isComposing false → judged: what the receiver does has not happened, the field
 *      holds the text and the focus, the event is not defaultPrevented (left to the IME)
 *   2. Enter with keyCode / which 13 → judged: it has happened, once. Without 2 a green 1 would say nothing.
 *
 * The receivers (each a gate; one JSON line per judgement in `$VELLIS_GATE_SHOTS/issue1084-report.jsonl`, `pass`
 * true / false; a line without `pass` is a fact; `environment: true` = the environment stopped that receiver):
 *   T   the terminal's search field: the match selected in the terminal moves to the next one. The match is read by a
 *       made-up `copy` event on the terminal (its clipboardData is an object of this gate: the clipboard is not touched),
 *       before and after the keydown in the same turn of the page: the bar that opened makes the terminal shorter a frame
 *       later, and xterm.js drops the selection when the number of rows changes — so the first match may be gone between
 *       two calls of the driver. With no match selected, the bar's Next Match button selects one first;
 *       the terminal holds the word in three spellings of upper / lower case, so each match reads differently. The word is
 *       typed after `: ` at the shell's prompt and never entered (no command runs)
 *   W1  the Web tab's URL field: web_tab_create / web_tab_navigate is called
 *   W2  the Web tab's find-in-page field: web_tab_find is called
 *   N   Rename Session… on an agent's row of the Sessions panel: tmux_rename_session is called, and the field closes
 *   F   the find bar (words.txt, the word three times): `1 of 3` → `2 of 3`
 *   R   its replace field: one of the three words is replaced on the face (put back after; never saved)
 *   G   the Go To bar with a path that is not there: `File or folder not found`
 *   L   the Link field on a word of notes.md: the word becomes a link on the face (undone after; never saved)
 *
 * Nothing leaves this Mac and nothing is written: the commands in ANSWERS are answered in the page (a wrapper of
 * `window.fetch` over the gate recorder's, proven live before any Enter) and never reach Rust — so no web view is made,
 * no address is looked up, no tmux session is renamed. The one agent's row of the Sessions panel is made up there too;
 * its own list in Rust is not touched. The addresses in the answers are on loopback.
 * 要件111 (2026-12-24, main の取り込み; 契約1・7・9): the Agents panel is the Sessions panel (`panel-sessions`), and the
 * terminal of T is a Terminal session (File ▸ New Session… ▸ Terminal) on the THROWAWAY tmux server of run-gate-spec.sh
 * (TMUX_TMPDIR), killed at the end. What is judged is the same. The made-up row's session is not on that server, so it is
 * a row of its own.
 * Order: T, W1, W2 before any document is open (a Viewer behind the Web tab would take Edit ▸ Find too — the #1034 gate).
 *
 * Left out: Shift + Enter (the same line of each handler; the unit tests hold it), the Agents window's rename field (the
 * same AgentRowRenameInput as N), the Link editor's Text field (the same onLinkKeydown as L).
 *
 * The last `it` fails when any judgement failed, or a receiver was stopped by the environment or never judged — so the
 * wdio exit status is the verdict.
 *
 * Build and run (no real input, no Accessibility permission needed):
 *   pnpm tauri build --debug --no-bundle -f webdriver
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate1084
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate1084 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh issue1084
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const REPORT = 'issue1084-report.jsonl';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';

/** The fixtures (run-gate-spec.sh issue1084): words.txt = WORD on three lines; notes.md holds WORD once. */
const WORDS_FILE = 'words.txt';
const DOC_FILE = 'notes.md';
const WORD = 'gateword';
const uriOf = (rel: string) => `file://${path.join(root, rel).split(path.sep).join('/')}`;

/** The words and events of the product. */
const FIND_EVENT = 'menu_find'; // src/lib/find-in-document.ts MENU_FIND_EVENT
const REPLACE_EVENT = 'menu_find_replace'; // src/editor/cm-replace.ts MENU_FIND_REPLACE_EVENT
const GO_TO_EVENT = 'menu_go_to'; // src/lib/go-to-path.ts MENU_GO_TO_EVENT
const GO_TO_NOT_FOUND = 'File or folder not found'; // src/lib/go-to-path.ts GO_TO_NOT_FOUND_MESSAGE
const FORMAT_EVENT = 'menu_format'; // src/editor/commands.ts MENU_FORMAT_EVENT
const FORMAT_LINK = 'format-link'; // src/editor/commands.ts FormatItemId
const OPEN_URL_EVENT = 'menu_open_url'; // src/lib/web-tab/menu.ts MENU_OPEN_URL_EVENT
const AGENTS_SNAPSHOT_EVENT = 'agents_snapshot'; // src/lib/agents/snapshot.ts: the panel reads agent_panel_list again
const TOGGLE_PANEL_EVENT = 'menu_toggle_panel'; // View ▸ Panels ▸ …: the payload is the panel's id (the req102 gate)
const RENAME_SESSION = 'Rename Session…';

/** The same word in three spellings: the search ignores case, so each match selects another text. */
const TERMINAL_WORDS = ['GATE1084', 'Gate1084', 'gate1084'];

const LOOPBACK = 'http://127.0.0.1:9/';
const SESSION = 'gate-session';
/** One made-up row of this Mac's tmux (src/lib/agents/snapshot.ts AgentRow). */
const ROW = {
	key: 'gate1084',
	kind: 'claude',
	origin: { place: 'tmux', tty: null, session: SESSION },
	status: { kind: 'idle' },
	display: { symbol: '○', label: 'Idle', detail: null },
	name: 'gate1084',
	cwd: null,
	session_id: null,
	pid: null,
	started_at_ms: null,
	changed_at_ms: 0,
	msg: null,
	children: [],
	active_children: 0,
	usage: null,
	root: null,
};
/** The commands answered in the page (they never reach Rust), with their answers. */
const ANSWERS: Record<string, unknown> = {
	[IPC_PROBE_COMMAND]: 'answered in the page',
	web_tab_create: { label: 'gate-issue1084', url: LOOPBACK },
	web_tab_navigate: LOOPBACK,
	web_tab_find: null,
	'plugin:opener|open_url': null,
	tmux_rename_session: 'gate-renamed',
	agent_panel_list: { rows: [ROW], rootDisplay: '~/gate1084', home: '/gate1084', remote: false, tmuxAvailable: true, claudeFound: true, codexFound: true, failure: null, defaultName: 'gate', worktrees: {} },
};

const SEL = {
	findInput: '[data-testid="find-bar"] [data-testid="find-input"]',
	findCount: '[data-testid="find-bar"] [data-testid="find-count"]',
	findClose: '[data-testid="find-bar"] [data-testid="find-close"]',
	replaceInput: '[data-testid="find-bar"] [data-testid="replace-input"]',
	goToInput: '[data-testid="go-to-bar"] [data-testid="go-to-input"]',
	goToMessage: '[data-testid="go-to-bar"] [data-testid="go-to-message"]',
	goToClose: '[data-testid="go-to-bar"] [data-testid="go-to-close"]',
	linkUrl: '[data-testid="markdown-editor"] [data-testid="link-editor"] [data-testid="link-url"]',
	terminalHelper: '.terminal-view .xterm-helper-textarea',
	terminalSearch: '.terminal-view input[aria-label="Find in terminal"]',
	terminalNext: '.terminal-view button[aria-label="Next Match"]',
	webUrl: 'input.web-url[placeholder^="Enter a URL"]',
	webFind: 'input[placeholder="Find in page"]',
	/** The Sessions panel (src/components/SessionsPanel.svelte). */
	sessionsPanel: '.sessions-panel',
	agentRow: `[data-testid="agents-row-${ROW.key}"]`,
	renameInput: `[data-testid="agents-rename-input-${ROW.key}"]`,
} as const;

// --- judgement ---------------------------------------------------------------------------------

const GATES = ['T', 'W1', 'W2', 'N', 'F', 'R', 'G', 'L'] as const;
type Gate = (typeof GATES)[number] | 'D';
const fails: string[] = [];
const stopped: string[] = [];
/** The receivers whose ordinary Enter was judged (the last judgement of twoEnters). */
const judged = new Set<string>();

function judge(gate: Gate, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}
/** A precondition that is not what is judged: this receiver stops (never green: the last it fails). */
function environment(gate: Gate, item: string, extra: Record<string, unknown> = {}): never {
	report(REPORT, { gate, item, environment: true, ...extra });
	stopped.push(`${gate}: ${item}`);
	throw new Error(`environment: ${gate}: ${item}`);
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

// --- the page (a field = the first VISIBLE match of its selector: a tab kept mounted behind may hold another) ------

/** The visible field's value and whether it has the focus; null = no visible field. */
async function readField(field: string): Promise<{ value: string; focused: boolean } | null> {
	return browser.execute((sel: string) => {
		const input = Array.from(document.querySelectorAll<HTMLInputElement>(sel)).find((el) => el.getClientRects().length > 0);
		return input ? { value: input.value, focused: document.activeElement === input } : null;
	}, field);
}
const fieldShown = (field: string, timeout = 10_000) => until(async () => (await readField(field)) !== null, timeout);
async function textOf(sel: string): Promise<string | null> {
	return browser.execute((s: string) => document.querySelector(s)?.textContent?.trim() ?? null, sel);
}
/** Put `text` in the visible field the way the page sees typing: focus, the value, then an `input` event. */
async function typeInto(field: string, text: string): Promise<void> {
	await browser.execute(
		(sel: string, v: string) => {
			const input = Array.from(document.querySelectorAll<HTMLInputElement>(sel)).find((el) => el.getClientRects().length > 0);
			if (!input) return;
			input.focus();
			input.value = v;
			input.dispatchEvent(new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText', isComposing: false }));
		},
		field,
		text,
	);
}
/** The terminal's selection around one keydown, read in the keydown's own turn of the page. */
interface Turn {
	/** No match was selected: the Next Match button was pressed first. */
	seeded: boolean;
	before: string | null;
	after: string | null;
}
interface Dispatched {
	keyCode: number;
	which: number;
	isComposing: boolean;
	defaultPrevented: boolean;
	/** The terminal's search field only. */
	turn?: Turn;
}
/**
 * One Enter keydown on the visible field; keyCode / which are defined on the event (WebKit's init does not take them).
 * `next` (the terminal's search field: its Next Match button) = the terminal's selection is read around it, in one turn.
 */
async function dispatchEnter(field: string, keyCode: 229 | 13, next: string | null = null): Promise<Dispatched | null> {
	return browser.execute(
		(sel: string, code: number, nextSel: string | null) => {
			const input = Array.from(document.querySelectorAll<HTMLInputElement>(sel)).find((el) => el.getClientRects().length > 0);
			if (!input) return null;
			const selection = () => (window as unknown as { __gate1084Selection?: () => string | null }).__gate1084Selection?.() ?? null;
			const seeded = nextSel !== null && selection() === null;
			if (seeded) document.querySelector<HTMLElement>(nextSel)?.click();
			const before = nextSel === null ? null : selection();
			const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, composed: true, isComposing: false });
			Object.defineProperty(ev, 'keyCode', { get: () => code });
			Object.defineProperty(ev, 'which', { get: () => code });
			input.dispatchEvent(ev);
			const sent = { keyCode: ev.keyCode, which: ev.which, isComposing: ev.isComposing, defaultPrevented: ev.defaultPrevented };
			return nextSel === null ? sent : { ...sent, turn: { seeded, before, after: selection() } };
		},
		field,
		keyCode,
		next,
	);
}
async function press(sel: string): Promise<boolean> {
	return browser.execute((s: string) => {
		const el = Array.from(document.querySelectorAll<HTMLElement>(s)).find((e) => e.getClientRects().length > 0);
		el?.click();
		return !!el;
	}, sel);
}

// --- the commands answered in the page -----------------------------------------------------------------

interface Call {
	cmd: string;
	args: Record<string, unknown> | null;
}
/** Answer ANSWERS' commands in the page, over the gate recorder's fetch (restoreGateRecorder takes both away). */
async function installAnswers(): Promise<void> {
	await browser.execute((answers: Record<string, unknown>) => {
		const w = window as unknown as { __gate1084?: Call[] };
		const calls: Call[] = [];
		w.__gate1084 = calls;
		const inner = window.fetch;
		const prefix = 'ipc://localhost/';
		window.fetch = function (this: typeof window, input: RequestInfo | URL, init?: RequestInit) {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
			const cmd = url.startsWith(prefix) ? decodeURIComponent(url.slice(prefix.length).split('?')[0] ?? '') : '';
			if (!Object.prototype.hasOwnProperty.call(answers, cmd)) return inner.call(this, input, init);
			calls.push({ cmd, args: typeof init?.body === 'string' ? (JSON.parse(init.body) as Call['args']) : null });
			return Promise.resolve(new Response(JSON.stringify(answers[cmd]), { status: 200, headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } }));
		} as typeof window.fetch;
	}, ANSWERS);
	const probe = await invokeFromPage<string>(IPC_PROBE_COMMAND);
	if (probe.value !== ANSWERS[IPC_PROBE_COMMAND]) throw new Error(`the page does not answer the commands itself (${JSON.stringify(probe)}); refusing to press Enter`);
}
async function calls(...cmds: string[]): Promise<Call[]> {
	const all = await browser.execute(() => (window as unknown as { __gate1084?: Call[] }).__gate1084 ?? []);
	return all.filter((c) => cmds.includes(c.cmd));
}

// --- one receiver: the two Enters --------------------------------------------------------------------

interface Receiver<T> {
	gate: Gate;
	what: string;
	field: string;
	text: string;
	/** What the receiver's Enter changes, as read now. */
	read: () => Promise<T>;
	/** The state the Enters start from (else the environment's). */
	ready?: (now: T) => boolean;
	/** The ordinary Enter did its work, once. */
	acted: (now: T, before: T) => boolean;
	does: string;
	/** The terminal's search field: its Next Match button (dispatchEnter's `next`). The states judged are the turn's. */
	next?: string;
}

/** The 229 Enter, then the ordinary one, on a receiver already open with its field shown. */
async function twoEnters<T>(r: Receiver<T>): Promise<void> {
	await typeInto(r.field, r.text);
	const ready = await until(async () => {
		const f = await readField(r.field);
		return f?.value === r.text && f.focused && (r.ready?.(await r.read()) ?? true);
	}, 5_000);
	const before = await r.read();
	const start = { field: await readField(r.field), state: before };
	if (!ready) environment(r.gate, `${r.what}: not ready for the Enters (the text, the focus, or the state they start from)`, start);
	fact(r.gate, `${r.what}: open with the text in the field`, start);

	// 1. the Enter that confirms a conversion: keyCode 229, isComposing false
	const ime = await dispatchEnter(r.field, 229, r.next);
	if (!ime || ime.keyCode !== 229 || ime.which !== 229 || ime.isComposing) environment(r.gate, 'the page could not build the 229 Enter', { event: ime });
	await browser.pause(700);
	const after = await r.read();
	const field = await readField(r.field);
	const nothing = ime.turn ? sameTurn(r.gate, ime.turn, after, (t) => t.after === t.before) : JSON.stringify(after) === JSON.stringify(before);
	judge(r.gate, `${r.what}: the keyCode 229 Enter (isComposing false) does nothing — not: ${r.does}`, nothing, ime.turn ? { later: after, event: ime } : { before, after, event: ime });
	judge(r.gate, `${r.what}: the field still holds the text and the focus after it`, field?.value === r.text && field.focused, { field, expected: r.text });
	judge(r.gate, `${r.what}: the 229 Enter is not defaultPrevented (left to the IME)`, !ime.defaultPrevented, { event: ime });
	fact(r.gate, 'screenshot after the 229 Enter', { file: await shot(`issue1084-${r.gate.toLowerCase()}-after-229`).catch((e) => String(e)) });

	// 2. the ordinary Enter: keyCode 13
	const plain = await dispatchEnter(r.field, 13, r.next);
	if (!plain?.turn) await until(async () => r.acted(await r.read(), before), 5_000);
	await browser.pause(300); // a second time would show
	const now = await r.read();
	const works = plain?.turn ? sameTurn(r.gate, plain.turn, now, nextMatch) : plain !== null && r.acted(now, before);
	judged.add(r.gate);
	judge(r.gate, `${r.what}: the ordinary Enter (keyCode 13) works — ${r.does}`, works, plain?.turn ? { later: now, event: plain } : { before, now, event: plain });
}

/**
 * The terminal's search field: `holds` on the selection around the keydown, and the selection read `later` (after the
 * pause) is still that one or gone by itself — never another match (the search done late, or twice).
 */
function sameTurn(gate: Gate, turn: Turn, later: unknown, holds: (t: Turn) => boolean): boolean {
	if (!TERMINAL_WORDS.includes(turn.before ?? '')) environment(gate, 'no match is selected in the terminal, also after the Next Match button', { turn });
	return holds(turn) && (later === null || later === turn.after);
}
/** The match after `before`'s, round the end: one step, not two. */
const nextMatch = (t: Turn) => t.after === TERMINAL_WORDS[(TERMINAL_WORDS.indexOf(t.before ?? '') + 1) % TERMINAL_WORDS.length];

// --- the receivers' openers and readers ------------------------------------------------------------------

/**
 * The page's reader of the text selected in the terminal (the search's match; null = none): xterm.js answers a `copy`
 * event with it. The event's clipboardData is an object made here, so the clipboard is never touched.
 */
async function installSelectionReader(): Promise<void> {
	await browser.execute(() => {
		(window as unknown as { __gate1084Selection?: () => string | null }).__gate1084Selection = () => {
			const xterm = Array.from(document.querySelectorAll<HTMLElement>('.terminal-view .xterm')).find((el) => el.getClientRects().length > 0);
			let text: string | null = null;
			const ev = new Event('copy', { bubbles: false, cancelable: true });
			Object.defineProperty(ev, 'clipboardData', { value: { setData: (_type: string, data: string) => (text = data) } });
			xterm?.dispatchEvent(ev);
			return text;
		};
	});
}
async function terminalSelection(): Promise<string | null> {
	return browser.execute(() => (window as unknown as { __gate1084Selection?: () => string | null }).__gate1084Selection?.() ?? null);
}

async function openFile(gate: Gate, rel: string, shown: () => Promise<unknown>): Promise<void> {
	try {
		await clickExplorerRow(uriOf(rel));
		await shown();
	} catch (e) {
		environment(gate, `${rel} could not be opened from the Explorer: ${String(e)}`);
	}
}

/** Select WORD in the ProseMirror face through the DOM selection (ProseMirror reads selectionchange; the #1034 gate). */
async function selectWord(): Promise<string> {
	return browser.execute(
		(pmSel: string, word: string) => {
			const pm = document.querySelector<HTMLElement>(pmSel);
			if (!pm) return '';
			pm.focus();
			const walker = document.createTreeWalker(pm, NodeFilter.SHOW_TEXT);
			for (let n = walker.nextNode(); n; n = walker.nextNode()) {
				const at = (n.textContent ?? '').indexOf(word);
				if (at < 0) continue;
				const sel = window.getSelection();
				sel?.setBaseAndExtent(n, at, n, at + word.length);
				return sel?.toString() ?? '';
			}
			return '';
		},
		MD_FACE,
		WORD,
	);
}
/** The links of the Markdown face, `text → href`. */
async function linksOnFace(): Promise<string[]> {
	return browser.execute((sel: string) => Array.from(document.querySelectorAll(`${sel} a[href]`)).map((a) => `${a.textContent} → ${a.getAttribute('href')}`), MD_FACE);
}

const readDisk = (rel: string): string | null => {
	try {
		return fs.readFileSync(path.join(root, rel), 'utf-8');
	} catch {
		return null;
	}
};

// --- the run -------------------------------------------------------------------------------------

describe('Issue #1084 gate: the Enter that confirms a conversion (keyCode 229, isComposing false) does nothing in each receiver; an ordinary Enter works', function () {
	this.timeout(600_000);
	const disk: Record<string, string | null> = {};

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcCapture(['tmux_open']);
		await installAnswers();
		for (const rel of [WORDS_FILE, DOC_FILE]) {
			await waitForExplorerRow(uriOf(rel), { timeout: 30_000, nudgeDir: root, nudgePrefix: 'issue1084-root' });
			disk[rel] = readDisk(rel);
		}
		fact('setup', 'the app is up', { root, answered_in_the_page: Object.keys(ANSWERS) });
	});

	afterEach(async function () {
		if (!DEVICE) return;
		const t = this.currentTest;
		if (t?.state === 'failed' && !String(t.err ?? '').includes('environment:')) {
			report(REPORT, { gate: 'failed', test: t.title, error: String(t.err ?? '') });
			fails.push(`it failed: ${t.title}`);
		}
		for (const sel of [SEL.findClose, SEL.goToClose]) await press(sel).catch(() => false);
	});

	after(async function () {
		if (!DEVICE) return;
		await restoreGateRecorder().catch(() => undefined);
	});

	it('T: the terminal’s search field — the next match', async () => {
		const refusal = await chooseNewTerminalSession();
		if (refusal !== null) environment('T', refusal);
		let id: unknown = null;
		const up = await until(async () => {
			id = ((await readCapturedIpc()).find((c) => c.cmd === 'tmux_open' && c.done)?.body as { id?: unknown } | null)?.id ?? null;
			return typeof id === 'number' && (await browser.execute((s: string) => document.querySelector(s) !== null, SEL.terminalHelper));
		}, 20_000);
		if (!up) environment('T', 'File ▸ New Session… ▸ Terminal did not show a terminal with a session', { id });
		// `: …` at the prompt, never entered: the line shows the words and no command runs.
		await browser.pause(1_500);
		const typed = await invokeFromPage('terminal_write', { id, data: Array.from(Buffer.from(`: ${TERMINAL_WORDS.join(' ')}`, 'utf8')) });
		if (!typed.ok) environment('T', 'terminal_write failed', { error: typed.error });
		await browser.pause(1_500);
		// Command + F reaches xterm.js's keydown on its helper textarea (as the #985 gate).
		await browser.execute((s: string) => {
			const ta = document.querySelector<HTMLTextAreaElement>(s);
			ta?.focus();
			ta?.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', keyCode: 70, metaKey: true, bubbles: true, cancelable: true }));
		}, SEL.terminalHelper);
		if (!(await fieldShown(SEL.terminalSearch))) environment('T', 'Command + F (a keydown on xterm’s helper textarea) did not open the terminal’s search bar');
		await installSelectionReader();
		await twoEnters({
			gate: 'T',
			what: 'the terminal’s search field',
			field: SEL.terminalSearch,
			text: 'gate1084',
			read: terminalSelection,
			next: SEL.terminalNext,
			acted: (now, was) => now !== null && now !== was && TERMINAL_WORDS.includes(now),
			does: 'the next match is selected',
		});
	});

	it('W1 / W2: the Web tab’s URL field — go; its find-in-page field — the next match (no web view is made)', async () => {
		await emitMenu(OPEN_URL_EVENT);
		if (!(await fieldShown(SEL.webUrl))) environment('W1', 'File ▸ Open URL… did not show a Web tab with the URL field');
		await twoEnters({
			gate: 'W1',
			what: 'the Web tab’s URL field',
			field: SEL.webUrl,
			text: '127.0.0.1:9',
			read: () => calls('web_tab_create', 'web_tab_navigate'),
			ready: (now) => now.length === 0,
			acted: (now) => now.length === 1 && now[0]?.cmd === 'web_tab_create' && now[0].args?.url === '127.0.0.1:9',
			does: 'the address is opened (one web_tab_create)',
		});
		await emitMenu(FIND_EVENT);
		if (!(await fieldShown(SEL.webFind))) environment('W2', 'Edit ▸ Find with the Web tab in front did not open Find in page');
		await twoEnters({
			gate: 'W2',
			what: 'the Web tab’s find-in-page field',
			field: SEL.webFind,
			text: 'gate',
			read: () => calls('web_tab_find'),
			ready: (now) => now.length === 0,
			acted: (now) => now.length === 1 && now[0]?.args?.query === 'gate',
			does: 'the page is searched (one web_tab_find)',
		});
	});

	it('N: Rename Session… on an agent’s row of the Sessions panel — the rename is sent', async () => {
		const shown = () => browser.execute((s: string) => (document.querySelector(s)?.getClientRects().length ?? 0) > 0, SEL.sessionsPanel);
		if (!(await shown())) await emitEvent(TOGGLE_PANEL_EVENT, 'sessions');
		if (!(await until(shown, 5_000))) environment('N', 'View ▸ Panels ▸ Sessions did not show the Sessions panel');
		await emitMenu(AGENTS_SNAPSHOT_EVENT);
		if (!(await until(() => browser.execute((s: string) => (document.querySelector(s)?.getClientRects().length ?? 0) > 0, SEL.agentRow), 10_000))) {
			environment('N', 'the Sessions panel does not show the made-up row');
		}
		await browser.execute((s: string) => {
			const row = document.querySelector<HTMLElement>(s);
			const box = row?.getBoundingClientRect();
			row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: (box?.left ?? 0) + 8, clientY: (box?.top ?? 0) + 8 }));
		}, SEL.agentRow);
		await until(
			() =>
				browser.execute(
					(panel: string, label: string) => {
						const item = Array.from(document.querySelectorAll<HTMLElement>(`${panel} .sessions-menu-row [role="menuitem"]`)).find((e) => e.textContent?.trim() === label);
						item?.click();
						return !!item;
					},
					SEL.sessionsPanel,
					RENAME_SESSION,
				),
			5_000,
		);
		if (!(await fieldShown(SEL.renameInput, 5_000))) environment('N', `the row's menu ▸ ${RENAME_SESSION} did not open the name field`);
		await twoEnters({
			gate: 'N',
			what: 'the rename field of an agent’s row',
			field: SEL.renameInput,
			text: 'gate-renamed',
			read: async () => ({ sent: await calls('tmux_rename_session'), open: (await readField(SEL.renameInput)) !== null }),
			ready: (now) => now.sent.length === 0,
			acted: (now) => now.sent.length === 1 && now.sent[0]?.args?.session === SESSION && now.sent[0].args.name === 'gate-renamed' && !now.open,
			does: 'the new name is sent (one tmux_rename_session) and the field closes',
		});
	});

	it('F / R: the find bar — the next match; its replace field — one replacement', async () => {
		await openFile('F', WORDS_FILE, () => waitForFace(WORD));
		await emitMenu(FIND_EVENT);
		if (!(await fieldShown(SEL.findInput))) environment('F', `Edit ▸ Find’s event did not open the find bar on ${WORDS_FILE}`);
		await twoEnters({
			gate: 'F',
			what: 'the find bar',
			field: SEL.findInput,
			text: WORD,
			read: () => textOf(SEL.findCount),
			ready: (now) => now === '1 of 3',
			acted: (now) => now === '2 of 3',
			does: 'the next match (1 of 3 → 2 of 3)',
		});

		await emitMenu(REPLACE_EVENT);
		if (!(await fieldShown(SEL.replaceInput))) environment('R', 'Edit ▸ Find and Replace…’s event did not show the replace field');
		const count = (text: string | null, word: string) => (text ?? '').split(word).length - 1;
		await twoEnters({
			gate: 'R',
			what: 'the replace field',
			field: SEL.replaceInput,
			text: 'swapped',
			read: faceText,
			ready: (now) => count(now, WORD) === 3 && count(now, 'swapped') === 0,
			acted: (now) => count(now, WORD) === 2 && count(now, 'swapped') === 1,
			does: 'one match is replaced on the face',
		});
		await revertFace(disk[WORDS_FILE] ?? '');
	});

	it('G: the Go To bar — go (a path that is not there)', async () => {
		await emitMenu(GO_TO_EVENT);
		if (!(await fieldShown(SEL.goToInput))) environment('G', 'Go ▸ Go to Path…’s event did not open the Go To bar');
		await twoEnters({
			gate: 'G',
			what: 'the Go To bar',
			field: SEL.goToInput,
			text: 'gate1084/none.md',
			read: () => textOf(SEL.goToMessage),
			ready: (now) => now === '',
			acted: (now) => now === GO_TO_NOT_FOUND,
			does: `the path is looked for (“${GO_TO_NOT_FOUND}”)`,
		});
	});

	it('L: the Link field of the Markdown editing face — the link is applied', async () => {
		await openFile('L', DOC_FILE, () => browser.waitUntil(async () => ((await mdFaceText()) ?? '').includes(WORD), { timeout: 30_000 }));
		const selected = await selectWord();
		await browser.pause(400);
		await emitEvent(FORMAT_EVENT, FORMAT_LINK);
		if (selected !== WORD || !(await fieldShown(SEL.linkUrl))) environment('L', `Format ▸ Link…’s event did not open the Link field on "${WORD}"`, { selected });
		await twoEnters({
			gate: 'L',
			what: 'the Link field',
			field: SEL.linkUrl,
			text: 'gate1084.md',
			read: async () => ({ links: await linksOnFace(), open: (await readField(SEL.linkUrl)) !== null }),
			ready: (now) => now.links.length === 0,
			acted: (now) => JSON.stringify(now.links) === JSON.stringify([`${WORD} → gate1084.md`]) && !now.open,
			does: 'the word becomes a link and the field closes',
		});
		// Undone with the face's own Command + Z (a keydown), so that nothing is unsaved when the app quits.
		await until(async () => {
			if (!(await faceDirty())) return true;
			await browser.execute((s: string) => {
				document.querySelector(s)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', keyCode: 90, metaKey: true, bubbles: true, cancelable: true }));
			}, MD_FACE);
			return false;
		}, 3_000, 300);
		fact('L', 'the face after Command + Z', { unsaved: await faceDirty(), links: await linksOnFace() });
	});

	it('the files were not written', () => {
		for (const rel of [WORDS_FILE, DOC_FILE]) judge('D', `${rel}'s bytes are as they were before the run`, disk[rel] != null && readDisk(rel) === disk[rel]);
	});

	it('verdict: every judgement passed and every receiver was judged', () => {
		const neverJudged = GATES.filter((g) => !judged.has(g));
		fact('verdict', fails.length === 0 ? 'no judgement failed' : `${fails.length} judgement(s) failed`, { fails, stopped, never_judged: neverJudged });
		if (fails.length > 0) throw new Error(`issue1084 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
		if (stopped.length > 0) throw new Error(`issue1084 gate: stopped as environment:\n${stopped.join('\n')}`);
		if (neverJudged.length > 0) throw new Error(`issue1084 gate: receivers never judged: ${neverJudged.join(', ')}`);
	});
});
