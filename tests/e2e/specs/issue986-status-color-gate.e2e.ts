import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { invokeFromPage, report, shot, waitForAppMounted } from '../gate-helpers';

/**
 * Issue #986 (Agents の窓の状態に色を付ける) — checked on the live Agents window of a webdriver build on a real screen,
 * by WebKit's own `getComputedStyle` (the jsdom test `AgentsWindowView.issue979.style.wiring.test.ts` B5 resolves the
 * same from the sources; the pure function is `src/lib/agents/status-color.test.ts`).
 *
 * The colours (Issue #986 「振る舞い」2・3): the symbol and the state's words (`display.symbol` + `display.label`) are
 *   Needs permission / Needs an answer / Sign-in required / Needs you → --color-warning-text
 *   Working → --color-success-text · Done → --color-accent-text · Error → --color-danger-text
 *   Idle / Unknown → --color-text-secondary
 * and the detail (` · <detail>`) stays --color-text-secondary; the sub-agent rows (child rows) the same. The text of the
 * status stays as it is (`<symbol> <label>[ · <detail>]`).
 *
 * The app, its throwaway home and the fake `claude` are those of `run-gate-spec.sh req94s2b main`
 * (req94s2b-fixtures.sh); issue986-fixtures.sh then replaces the fake's list with one session per state the agents
 * list can give (8: Needs permission, Needs an answer, Needs you + "sandbox request", Working, Done — busy, then idle
 * once this spec copies local-done.json over local.json —, Error — a background session that failed —, Idle, Unknown
 * + "zzz-986"). Nothing of the user's is touched: no real Claude Code session, no ~/.config/vellis, no ~/.ssh, no tmux
 * server (the home, the PATH and the `claude` are the run's own).
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/issue986-report.jsonl`; `pass` true / false, a
 * line without `pass` is a fact), in the theme the window has and with `<html data-theme>` set to light and to dark in
 * turn (put back afterwards). The token values are read from a probe element in the view (`color:
 * var(--color-warning-text, rgb(1, 2, 3))` and so on: the fallback tells a token that is not defined):
 *   - K0  the 5 tokens are defined and differ from one another (warning, success, accent, danger, secondary)
 *   - R   the rows of the fake `claude` (phase R): for each of the 8 sessions, the row (found by its name) shows the
 *         expected status text; its text pieces split at the end of `<symbol> <label>` — no piece runs across —; every
 *         piece of the symbol / label has the state's token colour, every piece of the detail --color-text-secondary
 *   - S   the states and rows only OSC 7501 gives (Sign-in required, Working with a progress) and the subagent lines: a
 *         snapshot with the 9 states (each row with 3 subagents, one per subagent state) is sent to the window itself
 *         (`plugin:event|emit` of `agents_snapshot`, as Rust sends it) and read before Rust's next list replaces it
 *         (read in the same page script; retried when Rust's list came in between). The same judgements on the
 *         parent rows; on the subagent lines (`subagent-status-<id>`, always shown) the mark alone in its state's token
 *     要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・5・6・(c)(e)): 前= 各行に 7501 の子 9 つ
 *     (9 つの状態)を `+n`(`agent-children-<key>`)で開き、`agent-children-list-<key>` の li の `記号 文字 · 詳細` を判定。
 *     後= 各行にサブエージェント 3 つ(作業中・止まっている?・終わった)。押さずに出ている `subagent-status-<id>` の記号だけを判定
 *   - screenshots of the window in light and dark (phase R)
 *   - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Build and run (no screen lock; the terminal needs no Accessibility permission unless the AX press of
 * Window ▸ Agents is wanted — without it the gate notes it and uses the command):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate986
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate986 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh issue986
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`.) Runs only under that script (VELLIS_GATE_DEVICE=1);
 * self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const FX_HOME = process.env.VELLIS_GATE_REQ94S2B_HOME ?? '';
const REPORT = 'issue986-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';

const AGENTS_LABEL = 'agents';

/** Issue #986: the token of each state (the expected values; not read from the implementation). */
const TOKEN_OF: Readonly<Record<string, TokenName>> = {
	needs_permission: 'warning',
	needs_answer: 'warning',
	sign_in_required: 'warning',
	needs_you: 'warning',
	working: 'success',
	done: 'accent',
	error: 'danger',
	idle: 'secondary',
	unknown: 'secondary',
};
type TokenName = 'warning' | 'success' | 'accent' | 'danger' | 'secondary';
const TOKEN_VAR: Readonly<Record<TokenName, string>> = {
	warning: '--color-warning-text',
	success: '--color-success-text',
	accent: '--color-accent-text',
	danger: '--color-danger-text',
	secondary: '--color-text-secondary',
};

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, item, pass, variant: VARIANT, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, variant: VARIANT, ...extra });
}

// --- the fixtures --------------------------------------------------------------------------------

interface Display {
	symbol: string;
	label: string;
	detail: string | null;
}
interface ExpectRow extends Display {
	name: string;
	kind: string;
}
interface Expect {
	local: string;
	local_done: string;
	flip: string;
	rows: ExpectRow[];
}
function readExpect(): Expect {
	return JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req94s2b', 'issue986-expect.json'), 'utf8')) as Expect;
}

/** Turn the fake's `s986-done` from busy to idle (atomically: a copy, then a rename over local.json). */
function flipDone(ex: Expect): void {
	const tmp = `${ex.local}.issue986-tmp`;
	fs.copyFileSync(ex.local_done, tmp);
	fs.renameSync(tmp, ex.local);
}

// --- AX: Window ▸ Agents (as in issue979-root-heading-gate.e2e.ts) -------------------------------------

function axEnv(): NodeJS.ProcessEnv {
	return { ...process.env, AXTOOL_EXPECT_EXE: bin };
}
function appPid(): number | null {
	if (!axtool || !bin) return null;
	try {
		const first = execFileSync(axtool, ['pids-of-exe', bin], { encoding: 'utf8', env: axEnv(), timeout: 30_000 }).trim().split('\n')[0];
		return first ? (JSON.parse(first) as { pid: number }).pid : null;
	} catch {
		return null;
	}
}
interface MenuItemFacts {
	title: string;
	enabled: boolean;
	mark?: string;
}
function agentsMenuItem(pid: number): MenuItemFacts | null {
	try {
		const out = execFileSync(axtool, ['menudetail', String(pid), 'Window'], { encoding: 'utf8', env: axEnv(), timeout: 30_000 });
		return (
			out
				.trim()
				.split('\n')
				.filter(Boolean)
				.map((line) => JSON.parse(line) as MenuItemFacts)
				.find((i) => i.title === 'Agents') ?? null
		);
	} catch {
		return null;
	}
}
function pressAgentsMenu(pid: number): { pressed: boolean; detail: string } {
	try {
		const out = execFileSync(axtool, ['menupress', String(pid), 'Window', 'Agents'], { encoding: 'utf8', env: axEnv(), timeout: 30_000 }).trim();
		const parsed = JSON.parse(out.split('\n').filter(Boolean).at(-1) ?? '{}') as { pressed?: boolean };
		return { pressed: parsed.pressed === true, detail: out };
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		return { pressed: false, detail: err.stderr?.trim() || err.message || String(e) };
	}
}

async function openAgentsWindow(gate: string): Promise<boolean> {
	const docHandle = await browser.getWindowHandle();
	const pid = appPid();
	let how = 'command';
	if (pid !== null) {
		const item = agentsMenuItem(pid);
		fact(gate, 'Window ▸ Agents before opening (AX)', { pid, item });
		if (item && !item.mark) {
			const r = pressAgentsMenu(pid);
			fact(gate, 'Window ▸ Agents pressed by AX', r);
			if (r.pressed) how = 'ax+command';
			await browser.pause(1500);
		}
	} else {
		fact(gate, 'no app pid (axtool / VELLIS_GATE_BIN): the window is opened by the command only', {});
	}
	await browser.switchToWindow(docHandle);
	const shown = await invokeFromPage<null>('agents_show_window');
	fact(gate, 'agents_show_window from the document window', { ok: shown.ok, error: shown.error, how });
	let handles: string[] = [];
	const found = await browser
		.waitUntil(
			async () => {
				handles = await browser.getWindowHandles();
				return handles.includes(AGENTS_LABEL);
			},
			{ timeout: 15_000, interval: 300 },
		)
		.then(() => true)
		.catch(() => false);
	if (!judge(gate, 'the window labelled "agents" exists after Window ▸ Agents / agents_show_window', found, { handles, docHandle })) return false;
	try {
		await browser.switchToWindow(AGENTS_LABEL);
	} catch (e) {
		judge(gate, 'the webdriver session switches to the Agents window', false, { error: String(e) });
		return false;
	}
	const view = await browser
		.waitUntil(async () => browser.execute(() => document.querySelector('[data-testid="agents-window-view"]') !== null), { timeout: 20_000, interval: 300 })
		.then(() => true)
		.catch(() => false);
	return judge(gate, 'the Agents window shows its view (data-testid=agents-window-view)', view, { url: await browser.getUrl().catch(() => null) });
}

// --- reading the status texts in the page --------------------------------------------------------

/** Where a status text is: a row by its name (phase R), a row by its key (phase S), or the n-th child of a row. */
interface Target extends Display {
	where: string;
	kind: string;
	rowName?: string;
	rowKey?: string;
	/** 要件122: a subagent line (its mark alone; `label` is '' and `detail` null). */
	childId?: string;
}
interface Piece {
	text: string;
	color: string;
	el: string;
}
interface StatusFacts {
	where: string;
	kind: string;
	found: boolean;
	text: string;
	outerColor: string | null;
	head: Piece[];
	detail: Piece[];
	mixed: string[];
	stray: string[];
}
interface Tokens {
	warning: string;
	success: string;
	accent: string;
	danger: string;
	secondary: string;
	/** The tokens whose var() fell back (not defined in the window). */
	undefinedNames: string[];
}
interface Reading {
	theme: string | null;
	tok: Tokens;
	statuses: StatusFacts[];
	emit: { sent: boolean; error: string | null; shown: boolean; keptToTheEnd: boolean } | null;
}

/**
 * Read the status texts of `targets`. `emit`: when not null, first send it as `agents_snapshot` to the window and wait
 * until every target row (and the opened child lists) is drawn; the reading is done in the same page script so Rust's
 * next list (every 2 s) has as little room as possible. `theme`: `<html data-theme>` for the reading (put back after).
 */
async function readStatuses(theme: 'light' | 'dark' | null, targets: Target[], emit: unknown | null): Promise<Reading> {
	return browser.executeAsync(
		(themeArg: string | null, targetsArg: Target[], emitArg: unknown, done: (r: Reading) => void) => {
			const collapse = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();
			const label = (e: Element) => `${e.tagName.toLowerCase()}${Array.from(e.classList).filter((c) => !c.startsWith('svelte-')).map((c) => `.${c}`).join('')}`;
			const head = (d: Display) => [d.symbol, d.label].filter((x) => x !== '').join(' ');
			const full = (d: Display) => `${head(d)}${d.detail ? ` · ${d.detail}` : ''}`;
			const statusOf = (t: Target): Element | null => {
				if (t.childId !== undefined) return document.querySelector(`[data-testid="subagent-status-${t.childId}"]`);
				if (t.rowKey !== undefined) return document.querySelector(`[data-testid="agent-status-${t.rowKey}"]`);
				const row = Array.from(document.querySelectorAll('[data-testid^="agent-row-"]')).find(
					(r) => collapse(r.querySelector('[data-testid^="agent-name-"]')?.textContent ?? null) === t.rowName,
				);
				return row?.querySelector('[data-testid^="agent-status-"]') ?? null;
			};
			const drawn = () =>
				targetsArg.every((t) => statusOf(t) !== null);
			const read = (emitFacts: Reading['emit']): Reading => {
				const html = document.documentElement;
				const before = html.getAttribute('data-theme');
				if (themeArg) html.setAttribute('data-theme', themeArg);
				try {
					const view = document.querySelector('[data-testid="agents-window-view"]') ?? document.body;
					const probe = document.createElement('span');
					probe.textContent = 'probe';
					view.appendChild(probe);
					const undefinedNames: string[] = [];
					const FALLBACK = 'rgb(1, 2, 3)';
					const tokenColor = (name: string) => {
						probe.style.setProperty('color', `var(${name}, ${FALLBACK})`);
						const v = getComputedStyle(probe).color;
						probe.style.removeProperty('color');
						if (v === FALLBACK) undefinedNames.push(name);
						return v;
					};
					const tok = {
						warning: tokenColor('--color-warning-text'),
						success: tokenColor('--color-success-text'),
						accent: tokenColor('--color-accent-text'),
						danger: tokenColor('--color-danger-text'),
						secondary: tokenColor('--color-text-secondary'),
						undefinedNames,
					};
					probe.remove();
					const statuses = targetsArg.map((t): StatusFacts => {
						const el = statusOf(t);
						const out: StatusFacts = { where: t.where, kind: t.kind, found: el !== null, text: collapse(el?.textContent ?? null), outerColor: el ? getComputedStyle(el).color : null, head: [], detail: [], mixed: [], stray: [] };
						if (!el) return out;
						const whole = full(t);
						const headEnd = head(t).length;
						const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
						let cursor = 0;
						for (let n = walker.nextNode(); n; n = walker.nextNode()) {
							const piece = collapse(n.textContent);
							if (piece === '') continue;
							const at = whole.indexOf(piece, cursor);
							if (at < 0 || whole.slice(cursor, at).trim() !== '') {
								out.stray.push(piece);
								continue;
							}
							const end = at + piece.length;
							cursor = end;
							const p = { text: piece, color: getComputedStyle(n.parentElement!).color, el: label(n.parentElement!) };
							if (end <= headEnd) out.head.push(p);
							else if (at >= headEnd) out.detail.push(p);
							else out.mixed.push(piece);
						}
						return out;
					});
					return { theme: html.getAttribute('data-theme'), tok, statuses, emit: emitFacts };
				} finally {
					if (themeArg) {
						if (before === null) html.removeAttribute('data-theme');
						else html.setAttribute('data-theme', before);
					}
				}
			};
			if (emitArg === null) {
				done(read(null));
				return;
			}
			const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
			const start = Date.now();
			internals.invoke('plugin:event|emit', { event: 'agents_snapshot', payload: emitArg }).then(
				() => {
					const tick = () => {
						if (drawn()) {
							const r = read({ sent: true, error: null, shown: true, keptToTheEnd: false });
							r.emit!.keptToTheEnd = drawn();
							done(r);
							return;
						}
						if (Date.now() - start > 3_000) {
							done(read({ sent: true, error: null, shown: false, keptToTheEnd: false }));
							return;
						}
						setTimeout(tick, 20);
					};
					tick();
				},
				(e: unknown) => done(read({ sent: false, error: String(e), shown: false, keptToTheEnd: false })),
			);
		},
		theme,
		targets,
		emit,
	) as Promise<Reading>;
}

// --- the judgements --------------------------------------------------------------------------------

function judgeTokens(gate: string, r: Reading): boolean {
	const t = r.tok;
	const values = [t.warning, t.success, t.accent, t.danger, t.secondary];
	return judge('K0', `${gate}: the 5 status tokens are defined and differ (warning, success, accent, danger, secondary)`, t.undefinedNames.length === 0 && new Set(values).size === 5, { tok: t });
}

function judgeStatuses(gate: string, phase: string, r: Reading, targets: Target[]): void {
	for (const t of targets) {
		const s = r.statuses.find((x) => x.where === t.where);
		const want = r.tok[TOKEN_OF[t.kind] ?? 'secondary'];
		const whole = `${[t.symbol, t.label].filter((x) => x !== '').join(' ')}${t.detail ? ` · ${t.detail}` : ''}`;
		if (!s || !s.found) {
			judge(phase, `${gate}: ${t.where} is shown`, false, { status: s });
			continue;
		}
		judge(phase, `${gate}: ${t.where} reads "${whole}" (the symbol and words unchanged)`, s.text === whole, { text: s.text });
		judge(phase, `${gate}: ${t.where}: no text piece runs across the symbol / label and the detail`, s.mixed.length === 0 && s.stray.length === 0 && s.head.length > 0 && (t.detail === null || s.detail.length > 0), { head: s.head, detail: s.detail, mixed: s.mixed, stray: s.stray });
		judge(phase, `${gate}: ${t.where} [${t.kind}]: the symbol / label are ${TOKEN_VAR[TOKEN_OF[t.kind] ?? 'secondary']} (${want})`, s.head.length > 0 && s.head.every((p) => p.color === want), { head: s.head, outerColor: s.outerColor });
		if (t.detail !== null) judge(phase, `${gate}: ${t.where} [${t.kind}]: the detail is --color-text-secondary (${r.tok.secondary})`, s.detail.length > 0 && s.detail.every((p) => p.color === r.tok.secondary), { detail: s.detail });
	}
}

/** Phase S: the 9 states as Rust sends them, each row with 9 children (one per state, in a turned order). */
const NINE: { status: { kind: string; detail?: unknown }; display: Display }[] = [
	{ status: { kind: 'needs_permission' }, display: { symbol: '◆', label: 'Needs permission', detail: null } },
	{ status: { kind: 'needs_answer' }, display: { symbol: '◆', label: 'Needs an answer', detail: null } },
	{ status: { kind: 'sign_in_required' }, display: { symbol: '◆', label: 'Sign-in required', detail: null } },
	{ status: { kind: 'needs_you', detail: 'sandbox request' }, display: { symbol: '◆', label: 'Needs you', detail: 'sandbox request' } },
	{ status: { kind: 'working', detail: 40 }, display: { symbol: '●', label: 'Working', detail: '40%' } },
	{ status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null } },
	{ status: { kind: 'error', detail: 'build failed' }, display: { symbol: '✕', label: 'Error', detail: 'build failed' } },
	{ status: { kind: 'idle' }, display: { symbol: '○', label: 'Idle', detail: null } },
	{ status: { kind: 'unknown', detail: 'zzz' }, display: { symbol: '?', label: 'Unknown', detail: 'zzz' } },
];
const SYN_KEY = (i: number) => `issue986:${i}`;
/** 要件122: the 3 subagent states (契約3・4・6) as Rust sends them. */
const SUB: { state: string; status: { kind: string; detail?: unknown }; display: Display }[] = [
	{ state: 'running', status: { kind: 'working', detail: null }, display: { symbol: '●', label: 'Working', detail: null } },
	{ state: 'stalled', status: { kind: 'unknown', detail: null }, display: { symbol: '?', label: 'Unknown', detail: null } },
	{ state: 'finished', status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null } },
];

function syntheticSnapshot(): unknown {
	const now = Date.now();
	const rows = NINE.map((s, i) => ({
		key: SYN_KEY(i),
		kind: 'claude',
		origin: { place: 'other', tty: null },
		status: s.status,
		display: s.display,
		name: `s986-syn-${s.status.kind}`,
		cwd: '~/issue986-synthetic',
		session_id: `issue986-syn-${i}`,
		pid: null,
		started_at_ms: now - 600_000,
		changed_at_ms: now - 60_000,
		msg: null,
		children: SUB.map((c, j) => ({
			id: `issue986-c${i}-${j}`,
			state: c.state,
			status: c.status,
			display: c.display,
			team: null,
			agent_type: 'general-purpose',
			description: `child ${c.state}`,
			model: 'Sonnet 5.5',
			started_at_ms: now - 120_000,
			finished_at_ms: c.state === 'finished' ? now - 60_000 : null,
			children: [],
			more: 0,
		})),
		active_children: 1,
		usage: null,
		root: null,
	}));
	return {
		machines: [
			{
				name: 'This Mac',
				places: [],
				remote: null,
				roots: [{ path: '/issue986/synthetic', display_path: '~/issue986-synthetic', name: 'issue986-synthetic', parent_hint: null, waiting: 4, rows }],
			},
		],
		waiting_count: 4,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: now,
		generated_at_ms: now,
	};
}

function syntheticTargets(): Target[] {
	const out: Target[] = [];
	NINE.forEach((s, i) => {
		out.push({ where: `S row ${s.status.kind}`, kind: s.status.kind, rowKey: SYN_KEY(i), ...s.display });
		SUB.forEach((c, j) => {
			out.push({ where: `S row ${s.status.kind} subagent ${c.state}`, kind: c.status.kind, rowKey: SYN_KEY(i), childId: `issue986-c${i}-${j}`, symbol: c.display.symbol, label: '', detail: null });
		});
	});
	return out;
}

async function shotIn(theme: 'light' | 'dark', name: string): Promise<string> {
	const was = await browser.execute((t) => {
		const html = document.documentElement;
		const w = html.getAttribute('data-theme');
		html.setAttribute('data-theme', t);
		return w;
	}, theme);
	await browser.pause(400);
	try {
		return await shot(name);
	} finally {
		await browser.execute((w) => {
			const html = document.documentElement;
			if (w === null) html.removeAttribute('data-theme');
			else html.setAttribute('data-theme', w);
		}, was);
	}
}

// --- the run -------------------------------------------------------------------------------------

describe('Issue #986 gate: the Agents window colours each state’s symbol and words; the detail stays secondary', function () {
	this.timeout(300_000);
	let opened = false;
	let ex: Expect | null = null;
	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		try {
			ex = readExpect();
		} catch (e) {
			judge('setup', 'the issue986 fixtures are there (<home>/.req94s2b/issue986-expect.json)', false, { home: FX_HOME, error: String(e) });
		}
		fact('setup', 'the app is up with the req94s2b + issue986 fixtures', { variant: VARIANT, home: FX_HOME, expect: ex, pid: appPid() });
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
	});
	after(function () {
		if (!DEVICE) return;
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails });
	});

	it('the Agents window opens (Window ▸ Agents / agents_show_window)', async () => {
		opened = await openAgentsWindow('G0');
	});

	it('R: the rows of the fake claude (8 states) — the symbol / label in the state’s token, the detail secondary; as shown, light, dark', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		if (!ex) throw new Error('no issue986 fixtures');
		const rows = ex.rows;
		const flip = rows.find((r) => r.name === ex!.flip)!;
		const targets: Target[] = rows.map((r) => ({ where: `R ${r.name}`, kind: r.kind, rowName: r.name, symbol: r.symbol, label: r.label, detail: r.detail }));
		// 1) every row is there, the one that turns Done still Working (busy)
		const beforeFlip = targets.map((t) => (t.rowName === flip.name ? { ...t, kind: 'working', symbol: '●', label: 'Working', detail: null } : t));
		const start = Date.now();
		let first = await readStatuses(null, beforeFlip, null);
		while (!first.statuses.every((s) => s.found && s.text !== '') && Date.now() - start < 45_000) {
			await browser.pause(500);
			first = await readStatuses(null, beforeFlip, null);
		}
		if (!judge('R', `the 8 rows of the fake claude are shown within 45 s (${flip.name} still Working)`, first.statuses.every((s) => s.found), { reading: first })) return;
		// 2) busy → idle: the row turns Done (finished, not yet seen)
		flipDone(ex);
		fact('R', `${ex.local_done} copied over ${ex.local} (${flip.name}: busy → idle)`, {});
		const t0 = Date.now();
		let after = await readStatuses(null, targets, null);
		while (after.statuses.find((s) => s.where === `R ${flip.name}`)?.text !== '✓ Done' && Date.now() - t0 < 30_000) {
			await browser.pause(500);
			after = await readStatuses(null, targets, null);
		}
		judge('R', `${flip.name} shows ✓ Done within 30 s of busy → idle`, after.statuses.find((s) => s.where === `R ${flip.name}`)?.text === '✓ Done', { status: after.statuses.find((s) => s.where === `R ${flip.name}`) });
		// 3) the judgements, as shown and with light / dark set
		fact('R', 'the reading as the window has it', { reading: after });
		judgeTokens(`R as shown (data-theme=${after.theme ?? 'none'})`, after);
		judgeStatuses(`as shown (data-theme=${after.theme ?? 'none'})`, 'R', after, targets);
		for (const theme of ['light', 'dark'] as const) {
			const r = await readStatuses(theme, targets, null);
			fact('R', `the reading with <html data-theme="${theme}">`, { reading: r });
			judgeTokens(`R data-theme=${theme}`, r);
			judgeStatuses(`data-theme=${theme}`, 'R', r, targets);
			fact('R', `screenshot of the Agents window, data-theme=${theme}`, { file: await shotIn(theme, `issue986-status-${theme}`) });
		}
		const back = await browser.execute(() => document.documentElement.getAttribute('data-theme'));
		judge('R', 'the window’s data-theme is put back after the readings', back === after.theme, { before: after.theme, after: back });
	});

	it('S: the 9 states and the sub-agent rows (a snapshot sent to the window itself) — light and dark', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		const targets = syntheticTargets();
		for (const theme of ['light', 'dark'] as const) {
			let r: Reading | null = null;
			for (let attempt = 1; attempt <= 5; attempt++) {
				r = await readStatuses(theme, targets, syntheticSnapshot());
				fact('S', `data-theme=${theme}: attempt ${attempt}`, { emit: r.emit, found: r.statuses.filter((s) => s.found).length, of: targets.length });
				if (!r.emit?.sent || (r.emit.shown && r.emit.keptToTheEnd)) break;
				await browser.pause(300);
			}
			if (!judge('S', `data-theme=${theme}: the window draws the snapshot it was sent (9 rows, their 27 subagent lines) and keeps it through the reading`, !!r?.emit?.sent && r.emit.shown && r.emit.keptToTheEnd, { emit: r?.emit })) continue;
			fact('S', `the reading with <html data-theme="${theme}">`, { reading: r });
			judgeTokens(`S data-theme=${theme}`, r!);
			judgeStatuses(`data-theme=${theme}`, 'S', r!, targets);
			const kinds = (child: boolean) => new Set(targets.filter((t) => (t.childId !== undefined) === child).map((t) => t.kind));
			judge('S', `data-theme=${theme}: all 9 states were judged on parent rows and the 3 subagent states on the subagent lines`, kinds(false).size === 9 && kinds(true).size === 3, {});
		}
		fact('S', 'Rust’s next list (every 2 s) replaces the snapshot sent here; nothing is kept', {});
	});

	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`issue986 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
