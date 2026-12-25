import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
	assertIpcInterceptionWorks,
	type CapturedIpc,
	emitEvent,
	emitMenu,
	installGateRecorder,
	invokeFromPage,
	IPC_PROBE_COMMAND,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	shot,
	waitForAppMounted,
} from '../gate-helpers';

/**
 * Issue #1144 — two receivers of the keys around a conversion. The sister of the #1034 / #1084 gates: a webdriver build,
 * no real input; keydowns are dispatched on the field (keyCode / which defined on the event, `repeat` in its init).
 *
 *   K  the filter of the Keyboard Shortcuts tab (Help ▸ Keyboard Shortcuts’s event), holding `new win`:
 *      1. Escape with keyCode 229, isComposing false (the one that cancels a conversion) → judged: the filter and the
 *         filtered list are as they were, the field keeps the focus, the event is not defaultPrevented (left to the IME)
 *      2. Escape with keyCode 27 → judged: the filter is empty and the whole list is back
 *   N  the name field of Rename Session… on an agent's row of the Sessions panel, holding a new name:
 *      1. the Enter that confirms a conversion held down: keyCode 229, then three with keyCode 13 and repeat true
 *         → judged: no tmux_rename_session is called, tmux still has the old name, the field is open with the text and
 *         the focus. Whether a repeat is defaultPrevented is a fact, not judged (the Issue does not say)
 *      2. Enter with keyCode 13, repeat false → judged: one tmux_rename_session, tmux has the new name, the field closes
 * Without its 2, a green 1 would say nothing.
 *
 * tmux: tmux_rename_session is the real command, on a THROWAWAY server (TMUX_TMPDIR under the run's short base; this
 * spec's own tmux is always `-S <that socket>` — never the user's server). The spec starts one session there, and no
 * Enter is pressed unless the app's own tmux_list (every session) answers that session and nothing else. The server is
 * killed by the spec's `after` and by the script's trap.
 * The one agent's row of the Sessions panel is made up: agent_panel_list is answered in the page (a wrapper of
 * `window.fetch` over the gate recorder's, proven live first), so no Claude Code has to run in that session.
 * 要件111 (2026-12-25, main の取り込み; 契約1・2): the Agents panel is the Sessions panel. tmux_list is the real one and
 * attaches no agent to the throwaway session, so that session has a row of its own (Terminal) beside the made-up one;
 * the made-up agent's row is the one renamed here. What is judged is the same. The app looks for Claude Code
 * after a rename (要件113); the script gives it a fake `claude` without sessions, so nothing is typed anywhere.
 * The clipboard is not touched, no other app is brought to the front, nothing leaves this Mac.
 *
 * One JSON line per judgement in `$VELLIS_GATE_SHOTS/issue1144-report.jsonl` (`pass` true / false; a line without `pass`
 * is a fact; `environment: true` = the environment stopped that receiver). The last `it` fails when any judgement failed,
 * or a receiver was stopped or never judged — so the wdio exit status is the verdict.
 *
 * Left out: the Agents window's name field (the same AgentRowRenameInput as N), the real input methods.
 *
 * Build and run (no real input, no Accessibility permission needed):
 *   pnpm tauri build --debug --no-bundle -f webdriver
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate1144
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate1144 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh issue1144
 *   rm -f ~/Library/Preferences/vellis-gate1144.plist     # the unbundled binary's AppKit defaults (lib.sh)
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const REPORT = 'issue1144-report.jsonl';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const appHome = process.env.VELLIS_E2E_APP_HOME ?? '';
const base = process.env.VELLIS_GATE_ISSUE1144_BASE ?? '';
const tmuxTmp = process.env.TMUX_TMPDIR ?? '';

/** The words and events of the product. */
const SHORTCUTS_EVENT = 'menu_keyboard_shortcuts'; // src/lib/layout/tab-menu.ts MENU_KEYBOARD_SHORTCUTS_EVENT
const AGENTS_SNAPSHOT_EVENT = 'agents_snapshot'; // src/lib/agents/snapshot.ts: the panel reads agent_panel_list again
const TOGGLE_PANEL_EVENT = 'menu_toggle_panel'; // View ▸ Panels ▸ …: the payload is the panel's id (the #1084 gate)
const RENAME_SESSION = 'Rename Session…';
const RENAME_COMMAND = 'tmux_rename_session';

/** In the menu as File ▸ New Window. */
const FILTER = 'new win';

const SESSION = 'gate1144-before';
const RENAMED = 'gate1144-after';
/** One made-up row of this Mac's tmux (src/lib/agents/snapshot.ts AgentRow); its session is the throwaway server's. */
const ROW = {
	key: 'gate1144',
	kind: 'claude',
	origin: { place: 'tmux', tty: null, session: SESSION },
	status: { kind: 'idle' },
	display: { symbol: '○', label: 'Idle', detail: null },
	name: 'gate1144',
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
	agent_panel_list: { rows: [ROW], rootDisplay: '~/gate1144', home: '/gate1144', remote: false, tmuxAvailable: true, claudeFound: true, codexFound: true, failure: null, defaultName: 'gate', worktrees: {} },
};

const SEL = {
	filter: '[data-testid="keyboard-shortcuts-filter"]',
	shortcutName: '[data-testid="keyboard-shortcuts-list"] [data-testid="shortcut-name"]',
	/** The Sessions panel (src/components/SessionsPanel.svelte). */
	sessionsPanel: '.sessions-panel',
	agentRow: `[data-testid="agents-row-${ROW.key}"]`,
	renameInput: `[data-testid="agents-rename-input-${ROW.key}"]`,
} as const;

// --- judgement ---------------------------------------------------------------------------------

const GATES = ['K', 'N'] as const;
type Gate = (typeof GATES)[number];
const fails: string[] = [];
const stopped: string[] = [];
/** The receivers whose ordinary key was judged. */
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
/** Deep equality whatever the order of the keys: browser.execute does not keep the order of an object's keys. */
const same = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);

// --- the throwaway tmux server -----------------------------------------------------------------

const tmuxBin = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'].find((p) => fs.existsSync(p)) ?? '';
const tmuxSock = tmuxTmp ? path.join(tmuxTmp, `tmux-${process.getuid?.() ?? 0}`, 'default') : '';

/** Why the spec must not touch tmux (null = it may): the socket must be under the gate's own base. */
function tmuxRefusal(): string | null {
	if (!tmuxBin) return 'tmux is not installed (/opt/homebrew/bin/tmux, /usr/local/bin/tmux)';
	if (!base || !tmuxTmp.startsWith(`${base}/`)) return `TMUX_TMPDIR (${tmuxTmp}) is not under the gate's throwaway base (${base}); refusing to touch tmux`;
	return null;
}
/** The gate's tmux: always `-S <throwaway socket>` and `-f /dev/null`, never TMUX of this process. */
function tmux(args: string[]): string {
	const refusal = tmuxRefusal();
	if (refusal) throw new Error(refusal);
	return execFileSync(tmuxBin, ['-S', tmuxSock, '-f', '/dev/null', ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: { HOME: appHome || base, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', SHELL: '/bin/sh', TMUX_TMPDIR: tmuxTmp },
	});
}
const sessionNames = () => tmux(['list-sessions', '-F', '#{session_name}']).split('\n').filter(Boolean).sort();

// --- the page ----------------------------------------------------------------------------------

/** The field's value and whether it has the focus; null = not shown. */
async function readField(field: string): Promise<{ value: string; focused: boolean } | null> {
	return browser.execute((sel: string) => {
		const input = document.querySelector<HTMLInputElement>(sel);
		return input && input.getClientRects().length > 0 ? { value: input.value, focused: document.activeElement === input } : null;
	}, field);
}
const fieldShown = (field: string, timeout = 10_000) => until(async () => (await readField(field)) !== null, timeout);
/** Put `text` in the field the way the page sees typing: focus, the value, then an `input` event. */
async function typeInto(field: string, text: string): Promise<void> {
	await browser.execute(
		(sel: string, v: string) => {
			const input = document.querySelector<HTMLInputElement>(sel);
			if (!input) return;
			input.focus();
			input.value = v;
			input.dispatchEvent(new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText', isComposing: false }));
		},
		field,
		text,
	);
}

interface Key {
	key: 'Escape' | 'Enter';
	keyCode: number;
	repeat: boolean;
}
interface Dispatched extends Key {
	which: number;
	isComposing: boolean;
	defaultPrevented: boolean;
}
/** The Escape that cancels a conversion, as WebKit sends it after the compositionend. */
const CANCELLING_ESCAPE: Key = { key: 'Escape', keyCode: 229, repeat: false };
const PLAIN_ESCAPE: Key = { key: 'Escape', keyCode: 27, repeat: false };
/** The Enter that confirms a conversion, held down: its repeats are ordinary Enters but for `repeat`. */
const REPEATED_ENTER: Key = { key: 'Enter', keyCode: 13, repeat: true };
const HELD_ENTER: Key[] = [{ key: 'Enter', keyCode: 229, repeat: false }, REPEATED_ENTER, REPEATED_ENTER, REPEATED_ENTER];
const PLAIN_ENTER: Key = { key: 'Enter', keyCode: 13, repeat: false };

/** Keydowns on the field, in order (keyCode / which are defined on the event: WebKit's init does not take them). What each event read back. */
async function dispatchKeys(field: string, keys: Key[]): Promise<Dispatched[]> {
	return browser.execute(
		(sel: string, list: Key[]) => {
			const input = document.querySelector<HTMLInputElement>(sel);
			if (!input) return [];
			return list.map(({ key, keyCode, repeat }) => {
				const ev = new KeyboardEvent('keydown', { key, code: key, repeat, isComposing: false, bubbles: true, cancelable: true, composed: true });
				Object.defineProperty(ev, 'keyCode', { get: () => keyCode });
				Object.defineProperty(ev, 'which', { get: () => keyCode });
				input.dispatchEvent(ev);
				return { key, keyCode: ev.keyCode, which: ev.which, repeat: ev.repeat, isComposing: ev.isComposing, defaultPrevented: ev.defaultPrevented };
			});
		},
		field,
		keys,
	);
}
/** The page built the events as asked. */
const asAsked = (sent: Dispatched[], keys: Key[]) =>
	sent.length === keys.length && sent.every((e, i) => e.keyCode === keys[i]?.keyCode && e.which === e.keyCode && e.repeat === keys[i]?.repeat && !e.isComposing);

/** Answer ANSWERS' commands in the page, over the gate recorder's fetch (restoreGateRecorder takes both away). */
async function installAnswers(): Promise<void> {
	await browser.execute((answers: Record<string, unknown>) => {
		const inner = window.fetch;
		const prefix = 'ipc://localhost/';
		window.fetch = function (this: typeof window, input: RequestInfo | URL, init?: RequestInit) {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
			const cmd = url.startsWith(prefix) ? decodeURIComponent(url.slice(prefix.length).split('?')[0] ?? '') : '';
			if (!Object.prototype.hasOwnProperty.call(answers, cmd)) return inner.call(this, input, init);
			return Promise.resolve(new Response(JSON.stringify(answers[cmd]), { status: 200, headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } }));
		} as typeof window.fetch;
	}, ANSWERS);
	const probe = await invokeFromPage<string>(IPC_PROBE_COMMAND);
	if (probe.value !== ANSWERS[IPC_PROBE_COMMAND]) throw new Error(`the page does not answer the commands itself (${JSON.stringify(probe)}); refusing to go on`);
}

const shortcutNames = () => browser.execute((sel: string) => Array.from(document.querySelectorAll(sel)).map((el) => el.textContent ?? ''), SEL.shortcutName);
const renamesSent = async (): Promise<CapturedIpc[]> => (await readCapturedIpc()).filter((c) => c.cmd === RENAME_COMMAND);
const readRename = async () => ({ sent: await renamesSent(), sessions: sessionNames(), field: await readField(SEL.renameInput) });
const shotFact = async (gate: Gate, name: string) => fact(gate, 'screenshot', { file: await shot(`issue1144-${name}`).catch((e) => String(e)) });

// --- the run -------------------------------------------------------------------------------------

describe('Issue #1144 gate: the Escape that cancels a conversion keeps the shortcuts’ filter; a repeated Enter does not send a rename', function () {
	this.timeout(300_000);

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcCapture([RENAME_COMMAND]);
		await installAnswers();
		fact('setup', 'the app is up', { root, appHome, base, tmuxSock, tmuxBin, answered_in_the_page: Object.keys(ANSWERS) });
	});

	afterEach(function () {
		if (!DEVICE) return;
		const t = this.currentTest;
		if (t?.state === 'failed' && !String(t.err ?? '').includes('environment:')) {
			report(REPORT, { gate: 'failed', test: t.title, error: String(t.err ?? '') });
			fails.push(`it failed: ${t.title}`);
		}
	});

	after(async function () {
		if (!DEVICE) return;
		try {
			if (!tmuxRefusal() && fs.existsSync(tmuxSock)) tmux(['kill-server']);
		} catch (e) {
			fact('teardown', 'tmux kill-server failed', { error: String(e) });
		}
		await restoreGateRecorder().catch(() => undefined);
	});

	it('K: the filter of the Keyboard Shortcuts tab — the 229 Escape keeps it, an ordinary Escape empties it', async () => {
		await emitMenu(SHORTCUTS_EVENT);
		if (!(await fieldShown(SEL.filter)) || !(await until(async () => (await shortcutNames()).length > 0, 10_000))) {
			environment('K', 'Help ▸ Keyboard Shortcuts’s event did not show the tab with its list');
		}
		const all = await shortcutNames();
		await typeInto(SEL.filter, FILTER);
		const read = async () => ({ field: await readField(SEL.filter), names: await shortcutNames() });
		const filtered = { value: FILTER, focused: true };
		const ready = await until(async () => {
			const now = await read();
			return same(now.field, filtered) && now.names.length > 0 && now.names.length < all.length;
		}, 5_000);
		const before = await read();
		if (!ready) environment('K', 'the filter does not hold the text and the focus, or the list is not filtered', { before, all: all.length });
		fact('K', 'the list is filtered', { before, all: all.length });

		// 1. the Escape that cancels a conversion
		const ime = await dispatchKeys(SEL.filter, [CANCELLING_ESCAPE]);
		if (!asAsked(ime, [CANCELLING_ESCAPE])) environment('K', 'the page could not build the 229 Escape', { events: ime });
		await browser.pause(700);
		const after = await read();
		judge('K', 'the keyCode 229 Escape (isComposing false) keeps the filter, the focus and the filtered list', same(after, before), { before, after, events: ime });
		judge('K', 'the 229 Escape is not defaultPrevented (left to the IME)', ime[0]?.defaultPrevented === false, { events: ime });
		await shotFact('K', 'k-after-229');

		// 2. the ordinary Escape
		if (!same(after.field, filtered)) {
			// The 229 Escape emptied it (judged above): filter again, so that the ordinary Escape has something to empty.
			await typeInto(SEL.filter, FILTER);
			await until(async () => same((await read()).field, filtered), 5_000);
		}
		const plain = await dispatchKeys(SEL.filter, [PLAIN_ESCAPE]);
		if (!asAsked(plain, [PLAIN_ESCAPE])) environment('K', 'the page could not build the ordinary Escape', { events: plain });
		await until(async () => (await read()).field?.value === '', 5_000);
		const now = await read();
		judged.add('K');
		judge('K', 'the ordinary Escape (keyCode 27) empties the filter and the whole list is back', now.field?.value === '' && same(now.names, all), { field: now.field, names: now.names.length, all: all.length, events: plain });
	});

	it('N: Rename Session… on an agent’s row of the Sessions panel — a repeated Enter sends nothing, a pressed one renames the session', async () => {
		const refusal = tmuxRefusal();
		if (refusal) environment('N', refusal);
		try {
			tmux(['new-session', '-d', '-s', SESSION, '-x', '100', '-y', '30', '-c', root, 'exec sleep 900']);
		} catch (e) {
			environment('N', `the throwaway tmux session could not be started: ${String(e)}`);
		}
		// The app's own tmux must be the throwaway server: every session it lists is this gate's one.
		const listed = await invokeFromPage<{ rows: { name: string }[] }>('tmux_list', { showAll: true });
		const appSees = listed.value?.rows.map((r) => r.name) ?? null;
		if (!same(appSees, [SESSION])) environment('N', 'the app does not list the throwaway session alone; refusing to press Enter', { app_lists: appSees?.length ?? null, error: listed.error });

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
		await typeInto(SEL.renameInput, RENAMED);
		const start = { sent: [], sessions: [SESSION], field: { value: RENAMED, focused: true } };
		const ready = await until(async () => same(await readRename(), start), 5_000);
		const before = await readRename();
		if (!ready) environment('N', 'not ready for the Enters (the text, the focus, or the state they start from)', { before });
		fact('N', 'the name field is open with the new name', { before });

		// 1. the Enter that confirms a conversion, held down
		const held = await dispatchKeys(SEL.renameInput, HELD_ENTER);
		if (!asAsked(held, HELD_ENTER)) environment('N', 'the page could not build the held Enter', { events: held });
		await browser.pause(1_500); // a rename sent would have reached tmux
		const after = await readRename();
		judge('N', 'the repeated Enters (repeat true) send no tmux_rename_session', after.sent.length === 0, { sent: after.sent, events: held });
		judge('N', 'the tmux session keeps its name', same(after.sessions, [SESSION]), { sessions: after.sessions });
		judge('N', 'the name field is still open with the text and the focus', same(after.field, start.field), { field: after.field });
		await shotFact('N', 'n-after-repeat');
		if (!same(after, start)) return; // sent already (judged above): the pressed Enter has nothing to say; N stays not judged

		// 2. the Enter pressed again
		const plain = await dispatchKeys(SEL.renameInput, [PLAIN_ENTER]);
		if (!asAsked(plain, [PLAIN_ENTER])) environment('N', 'the page could not build the pressed Enter', { events: plain });
		await until(async () => {
			const now = await readRename();
			return now.sent[0]?.done === true && now.field === null;
		}, 10_000);
		await browser.pause(300); // a second time would show
		const now = await readRename();
		judged.add('N');
		judge('N', 'the pressed Enter (repeat false) sends one tmux_rename_session with the new name', now.sent.length === 1 && now.sent[0]?.ok === true && same(now.sent[0].args, { session: SESSION, name: RENAMED }), { sent: now.sent, events: plain });
		judge('N', 'the tmux session has the new name', same(now.sessions, [RENAMED]), { sessions: now.sessions });
		judge('N', 'the name field closes', now.field === null, { field: now.field });
	});

	it('verdict: every judgement passed and every receiver was judged', () => {
		const neverJudged = GATES.filter((g) => !judged.has(g));
		fact('verdict', fails.length === 0 ? 'no judgement failed' : `${fails.length} judgement(s) failed`, { fails, stopped, never_judged: neverJudged });
		if (fails.length > 0) throw new Error(`issue1144 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
		if (stopped.length > 0) throw new Error(`issue1144 gate: stopped as environment:\n${stopped.join('\n')}`);
		if (neverJudged.length > 0) throw new Error(`issue1144 gate: receivers never judged: ${neverJudged.join(', ')}`);
	});
});
