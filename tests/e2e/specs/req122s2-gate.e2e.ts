import { browser } from '@wdio/globals';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	clearCapturedIpc,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	report,
	setIpcBlock,
	setIpcCapture,
	shot,
	SHOTS_DIR,
	waitForAppMounted,
} from '../gate-helpers';

/**
 * 要件122 ステージ2 AC-122-11 (契約10: the subagents of the sessions on the remote machines, the same as on this Mac) —
 * checked on the live Agents window of a webdriver build on a real screen, against a real sshd (the unit tests are
 * `src-tauri/tests/acceptance_req122_stage2.rs` and `src/components/agents/AgentsWindowView.req122s2.wiring.test.ts`).
 *
 * The machine: the disposable sshd on 127.0.0.1 (scripts/e2e-sshd.sh, alias `vellis-e2e`; its own keys and known_hosts,
 * never the user's ~/.ssh, no network). The app runs in that sshd's fake home with agents.remoteHosts = ["vellis-e2e"]
 * (`req94s2b ssh`); This Mac has no session. req122s2-fixtures.sh gives the sshd's sessions a home of their own
 * (<base>/rhome, from the home's .zshenv) holding, in the shape Claude Code leaves them, the subagent records of one
 * remote session (the stage-1 set: a loop-item, a test-writer under it, a team member in the real shape, a long
 * description), and a fake `claude` list of three remote sessions: r122-parent (idle, with the subagents), r122-quiet
 * (idle, none) and r122-odd (idle, a sessionId not of the agreed form). Every conversation record (jsonl) holds a marker.
 * The same .zshenv logs every command run over the sshd (first line, sha256 of the rest, the whole text once) outside the
 * remote home, and runs it under the remote shell of the variant:
 *   zsh         zsh, as sshd hands it (the user's login shell in the user database is /bin/zsh, this Mac's default)
 *   bash / sh   zsh execs /bin/bash -c / /bin/sh -c with the same command (SHELL set to it)
 *   linux       as bash, with a GNU-form `stat` first on PATH whose %W (birth) is 0: no creation time
 *   zsh-prefix  a mutation (expected red): zsh runs the subagents command without its first body line, the body as it was
 *               before the zsh fix
 * The spec changes the remote's files the way Claude Code does (a meta.json rewritten with `"finished": true`), sets times
 * back instead of waiting (3 minutes, 30 minutes), and takes the parent out of the fake's list. No real input: webdriver
 * clicks in the page; the press of a row is intercepted at the IPC layer (agents_open_root is recorded, not run).
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req122s2-report.jsonl`; `pass` true / false; a line
 * without `pass` is a fact; `variant` is the remote's shell):
 *   - E   the user's login shell is /bin/zsh; the command over the sshd ran under the variant's shell; HOME is the remote's
 *   - G0  the Agents window opens; the IPC interception works
 *   - L   under r122-parent's remote row (vellis-e2e): the 4 lines with type, description, short model name, team name;
 *         nesting, order; all running; the parent Working although idle (契約7); its open mark; r122-quiet and r122-odd
 *         without lines (Idle, no mark but its space); no +N button
 *   - W   at the default width (440 px): every line's elapsed time (when it has one) inside the row's <li> and the card,
 *         the model whole, the long description cut on one line; again with a finished line. linux: a finished line has
 *         no elapsed time, the running ones have one
 *   - T   the marks fold / open (· 4 subagents), not a press of the row (no agents_open_root, not selected)
 *   - F   finished: data-state, faded, after the running ones; the parent still Working
 *   - G   finished 2 minutes before: still there after two more reads; 4 minutes before: gone
 *   - S   conversation records 31 min old: stalled?; the parent Idle again
 *   - P   a press on the parent row and on two subagent lines: the same one agents_open_root call each
 *   - X   the parent leaves the list: its row and every subagent line go; its session id is no longer asked for
 *   - C   the commands: every subagents command is `vl_sids='<ids>'` + the one body of the source (REMOTE_SUBAGENTS_BODY);
 *         the ids are of the agreed form and only of the listed sessions (never r122-odd's); no other command names the
 *         subagents folders
 *   - M   the marker is on no screen read, in no record outside the remote (app log, calls / runs logs, the commands,
 *         the app's home, this report)
 *   - R   the remote's home: no file added or removed; every file as it was but the meta.json the spec rewrote
 *   - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Build and run (no screen lock; nobody using the Mac):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate122s2
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool      (run-gate-spec.sh needs it; this spec does not use AX)
 *   export VELLIS_GATE_BIN=<out>/vellis-gate122s2 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req122s2 zsh     (then bash, sh, linux; zsh-prefix must be red)
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'zsh';
const BASE = process.env.VELLIS_GATE_REQ122S2_BASE ?? '';
const REPORT = 'req122s2-report.jsonl';
const AGENTS_LABEL = 'agents';
const LINUX = VARIANT === 'linux';
/** The remote is read every 10 s while the window is shown (REMOTE_POLL_INTERVAL_SHOWN): a change shows within a few reads. */
const CHANGE_TIMEOUT_MS = 45_000;
const OPEN_ROOT = 'agents_open_root';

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

interface ExpectSub {
	id: string;
	agent_type: string;
	description: string;
	model: string;
	team: string | null;
	parent: string | null;
	role: 'plain' | 'nested' | 'member' | 'long';
	custom_agent_type?: string;
}
interface Expect {
	shell: string;
	alias: string;
	port: number;
	app_home: string;
	sshd_dir: string;
	base: string;
	rhome: string;
	runs: string;
	cmds: string;
	calls: string;
	remote_json: string;
	remote_without_parent: string;
	marker: string;
	pwned: string;
	seen: { user_shell: string; dollar0: string; zsh_version: string; bash_version: string; shell_env: string; stat_c: string; bin_sh_is: string };
	project: string;
	subagents_dir: string;
	parent: { name: string; session_id: string };
	quiet: { name: string; session_id: string };
	odd: { name: string; session_id: string };
	subagents: ExpectSub[];
}
function readExpect(): Expect {
	return JSON.parse(fs.readFileSync(path.join(BASE, 'expect.json'), 'utf8')) as Expect;
}
const metaPath = (ex: Expect, id: string) => path.join(ex.subagents_dir, `agent-${id}.meta.json`);
const jsonlPath = (ex: Expect, id: string) => path.join(ex.subagents_dir, `agent-${id}.jsonl`);

/** Claude Code's way: the meta.json written again with `"finished": true` (a new file renamed over the old one). */
function finish(ex: Expect, id: string): void {
	const file = metaPath(ex, id);
	const meta = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
	meta.finished = true;
	fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(meta)}\n`);
	fs.renameSync(`${file}.tmp`, file);
}
/** Set a file's access and modification time `ago` ms back from now. */
function setBack(file: string, ago: number): number {
	const t = new Date(Date.now() - ago);
	fs.utimesSync(file, t, t);
	return fs.statSync(file).mtimeMs;
}
const sha256 = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

// --- the commands run over the sshd (runs.log: `<epoch> <sha of the rest> <sha of all> <first line>`) -------------

interface Run {
	at: number;
	rest: string;
	all: string;
	first: string;
}
function runs(ex: Expect): Run[] {
	const text = fs.existsSync(ex.runs) ? fs.readFileSync(ex.runs, 'utf8') : '';
	return text
		.split('\n')
		.filter((l) => l.length > 0)
		.map((line) => {
			const m = /^(\d+) ([0-9a-f]{64}) ([0-9a-f]{64}) (.*)$/.exec(line);
			return m ? { at: Number(m[1]), rest: m[2], all: m[3], first: m[4] } : { at: 0, rest: '', all: '', first: line };
		});
}
const SUBAGENTS_FIRST = "vl_sids='";
const subagentRuns = (ex: Expect) => runs(ex).filter((r) => r.first.startsWith(SUBAGENTS_FIRST));
/** The ids on a subagents command's first line (`vl_sids='<id> <id>'`), or null when the line is not of that form. */
function idsOf(first: string): string[] | null {
	const m = /^vl_sids='([^']*)'$/.exec(first);
	return m ? m[1].split(' ') : null;
}
/** Wait until `n` more subagents commands than `from` have started (each one after the previous read has ended). */
async function waitForRuns(ex: Expect, from: number, n: number, timeout = 40_000): Promise<boolean> {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		if (subagentRuns(ex).length >= from + n) return true;
		await browser.pause(500);
	}
	return false;
}

/** REMOTE_SUBAGENTS_BODY as the source has it (the text after the first line of every subagents command). */
function sourceBody(): string | null {
	const src = fs.readFileSync(path.join(process.cwd(), 'src-tauri/src/agents/subagents_remote.rs'), 'utf8');
	const m = /pub const REMOTE_SUBAGENTS_BODY: &str = r##"([\s\S]*?)"##;/.exec(src);
	return m ? m[1] : null;
}

// --- files ---------------------------------------------------------------------------------------

/** `<sha256 or -> <./relative path>` for every entry under `dir`, as req122s2-fixtures.sh writes rhome.list. */
function listing(dir: string): Map<string, string> {
	const out = new Map<string, string>();
	out.set('.', '-');
	const walk = (d: string, rel: string) => {
		for (const name of fs.readdirSync(d)) {
			const p = path.join(d, name);
			const r = `${rel}/${name}`;
			const st = fs.lstatSync(p);
			out.set(r, st.isFile() ? sha256(fs.readFileSync(p)) : '-');
			if (st.isDirectory()) walk(p, r);
		}
	};
	walk(dir, '.');
	return out;
}
function readListing(file: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
		if (!line) continue;
		const i = line.indexOf(' ');
		out.set(line.slice(i + 1), line.slice(0, i));
	}
	return out;
}
/** The files under `dir` that hold `needle` (grep -rlF; none → []). */
function filesHolding(dir: string, needle: string): string[] {
	try {
		return execFileSync('grep', ['-rlF', '--', needle, dir], { encoding: 'utf8', timeout: 60_000 }).split('\n').filter(Boolean);
	} catch (e) {
		const status = (e as { status?: number }).status;
		if (status === 1) return [];
		throw e;
	}
}

// --- the Agents window ---------------------------------------------------------------------------

async function openAgentsWindow(gate: string): Promise<boolean> {
	const shown = await invokeFromPage<null>('agents_show_window');
	fact(gate, 'agents_show_window from the document window', { ok: shown.ok, error: shown.error });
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
	if (!judge(gate, 'the window labelled "agents" exists after agents_show_window', found, { handles })) return false;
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
	return judge(gate, 'the Agents window shows its view (data-testid=agents-window-view)', view);
}

interface SubLine {
	id: string;
	state: string | null;
	status: string | null;
	team: string | null;
	type: string | null;
	desc: string | null;
	model: string | null;
	elapsed: string | null;
	opacity: number;
	expanded: string | null;
	text: string;
	geo: {
		lineRight: number;
		elapsedRight: number | null;
		elapsedWidth: number | null;
		modelRight: number | null;
		modelScroll: number | null;
		modelClient: number | null;
		descScroll: number | null;
		descClient: number | null;
		descLines: number | null;
		liRight: number | null;
		cardRight: number | null;
	};
	children: SubLine[];
}
interface RowFacts {
	key: string;
	name: string;
	machine: string | null;
	remote: string | null;
	status: string | null;
	selected: boolean;
	twisty: { expanded: string | null; label: string | null } | null;
	twistySpace: boolean;
	count: string | null;
	hasList: boolean;
	subs: SubLine[];
}
interface Reading {
	rows: RowFacts[];
	childrenToggles: number;
	subagentRowsInDocument: number;
	innerWidth: number;
	bodyText: string;
}

/** Every page text read in this run (the marker must be in none). */
const texts = new Set<string>();

async function readWindow(): Promise<Reading> {
	const r = (await browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		// A row's key holds the session id as the remote gave it (r122-odd's has quotes and spaces): escaped in every selector.
		const byId = (testid: string) => `[data-testid="${CSS.escape(testid)}"]`;
		const text = (root: Element, testid: string) => {
			const el = root.querySelector(byId(testid));
			return el ? collapse(el.textContent) : null;
		};
		const lines = (ul: Element | null): SubLine[] =>
			ul
				? Array.from(ul.children)
						.filter((li) => li.classList.contains('subagent-item'))
						.map((li) => {
							const row = li.querySelector(':scope > [data-testid^="subagent-row-"]') as HTMLElement | null;
							const id = row?.getAttribute('data-testid')?.slice('subagent-row-'.length) ?? '';
							const tw = row?.querySelector(byId(`subagent-twisty-${id}`)) ?? null;
							const el = (t: string) => (row ? (row.querySelector(byId(`${t}-${id}`)) as HTMLElement | null) : null);
							const right = (x: Element | null) => (x ? x.getBoundingClientRect().right : null);
							const elapsedEl = el('subagent-elapsed');
							const modelEl = el('subagent-model');
							const descEl = el('subagent-desc');
							let descLines: number | null = null;
							if (descEl) {
								const range = document.createRange();
								range.selectNodeContents(descEl);
								descLines = new Set(Array.from(range.getClientRects()).filter((x) => x.width > 0).map((x) => Math.round(x.top))).size;
							}
							return {
								id,
								state: row?.getAttribute('data-state') ?? null,
								status: row ? text(row, `subagent-status-${id}`) : null,
								team: row ? text(row, `subagent-team-${id}`) : null,
								type: row ? text(row, `subagent-type-${id}`) : null,
								desc: row ? text(row, `subagent-desc-${id}`) : null,
								model: row ? text(row, `subagent-model-${id}`) : null,
								elapsed: row ? text(row, `subagent-elapsed-${id}`) : null,
								opacity: row ? parseFloat(getComputedStyle(row).opacity) : NaN,
								expanded: tw ? tw.getAttribute('aria-expanded') : null,
								text: row ? collapse(row.textContent) : '',
								geo: {
									lineRight: row ? row.getBoundingClientRect().right : NaN,
									elapsedRight: right(elapsedEl),
									elapsedWidth: elapsedEl ? elapsedEl.getBoundingClientRect().width : null,
									modelRight: right(modelEl),
									modelScroll: modelEl ? modelEl.scrollWidth : null,
									modelClient: modelEl ? modelEl.clientWidth : null,
									descScroll: descEl ? descEl.scrollWidth : null,
									descClient: descEl ? descEl.clientWidth : null,
									descLines,
									liRight: right(li.closest('li.agent-row')),
									cardRight: right(li.closest('[data-testid="agents-root"]')),
								},
								children: lines(li.querySelector(`:scope > ${byId(`subagent-children-${id}`)}`)),
							};
						})
				: [];
		const rows = Array.from(document.querySelectorAll('li[data-testid^="agent-row-"]')).map((li): RowFacts => {
			const key = li.getAttribute('data-testid')!.slice('agent-row-'.length);
			const tw = li.querySelector(byId(`agent-twisty-${key}`));
			const list = li.querySelector(byId(`agent-subagents-${key}`));
			const machine = li.closest('[data-testid="agents-machine"]');
			return {
				key,
				name: text(li, `agent-name-${key}`) ?? '',
				machine: machine?.getAttribute('data-machine') ?? null,
				remote: machine?.getAttribute('data-remote') ?? null,
				status: text(li, `agent-status-${key}`),
				selected: li.classList.contains('selected'),
				twisty: tw ? { expanded: tw.getAttribute('aria-expanded'), label: tw.getAttribute('aria-label') } : null,
				twistySpace: li.querySelector(byId(`agent-twisty-space-${key}`)) !== null,
				count: text(li, `agent-subagent-count-${key}`),
				hasList: list !== null,
				subs: lines(list),
			};
		});
		return {
			rows,
			childrenToggles: document.querySelectorAll('[data-testid^="agent-children-toggle"]').length,
			subagentRowsInDocument: document.querySelectorAll('[data-testid^="subagent-row-"]').length,
			innerWidth: window.innerWidth,
			bodyText: document.body.innerText,
		};
	})) as Reading;
	texts.add(r.bodyText);
	return r;
}

const rowNamed = (r: Reading, name: string) => r.rows.find((x) => x.name === name);
function findLine(subs: SubLine[], id: string): SubLine | undefined {
	for (const s of subs) {
		if (s.id === id) return s;
		const c = findLine(s.children, id);
		if (c) return c;
	}
	return undefined;
}
const brief = (subs: SubLine[]): unknown => subs.map((s) => ({ id: s.id, state: s.state, type: s.type, desc: s.desc, model: s.model, team: s.team, elapsed: s.elapsed, opacity: s.opacity, expanded: s.expanded, children: brief(s.children) }));
const rowBrief = (row: RowFacts | undefined) =>
	row ? { key: row.key, machine: row.machine, remote: row.remote, status: row.status, selected: row.selected, twisty: row.twisty, twistySpace: row.twistySpace, count: row.count, hasList: row.hasList, subs: brief(row.subs) } : null;
function allLines(subs: SubLine[]): SubLine[] {
	return subs.flatMap((s) => [s, ...allLines(s.children)]);
}
const EPS = 0.5;

/** AC-122-6 at the default width: every line inside the card, the model whole, the long description cut on one line. */
function judgeLayout(gate: string, r: Reading, e: Expect, when: string): void {
	const p = rowNamed(r, e.parent.name);
	fact(gate, `the window's inner width ${when} (the default, not changed by the gate)`, { innerWidth: r.innerWidth });
	const subs = allLines(p?.subs ?? []);
	if (!judge(gate, `${when}: the lines are there to measure`, subs.length > 0, { lines: subs.length })) return;
	for (const s of subs) {
		const g = s.geo;
		if (LINUX && s.state === 'finished') {
			judge(gate, `${when}: ${s.id} (${s.type}, finished, no creation time): no elapsed time is drawn`, s.elapsed === null && g.elapsedRight === null, { elapsed: s.elapsed });
			judge(gate, `${when}: ${s.id}: the line's right edge is inside the parent row's <li>`, g.liRight !== null && g.lineRight <= g.liRight + EPS, { geo: g });
		} else {
			const inside = g.elapsedRight !== null && g.liRight !== null && g.cardRight !== null && (g.elapsedWidth ?? 0) > 0 && g.elapsedRight <= g.liRight + EPS && g.elapsedRight <= g.cardRight + EPS && g.lineRight <= g.liRight + EPS;
			judge(gate, `${when}: ${s.id} (${s.type}): the elapsed time (${s.elapsed}) is drawn and its right edge is inside the parent row's <li> and the card`, inside, { geo: g, elapsed: s.elapsed });
		}
		const modelWhole = g.modelRight !== null && g.modelScroll !== null && g.modelClient !== null && g.modelScroll <= g.modelClient && g.liRight !== null && g.modelRight <= g.liRight + EPS;
		judge(gate, `${when}: ${s.id}: the model name (${s.model}) is whole (scrollWidth <= clientWidth) and inside the <li>`, modelWhole, { geo: g, model: s.model });
		judge(gate, `${when}: ${s.id}: the description is on one line`, g.descLines === 1, { descLines: g.descLines });
	}
	const long = e.subagents.find((x) => x.role === 'long');
	const l = long ? subs.find((s) => s.id === long.id) : undefined;
	judge(gate, `${when}: the long description (${long?.description.length} characters) is cut (scrollWidth > clientWidth)`, l !== undefined && l.geo.descScroll !== null && l.geo.descClient !== null && l.geo.descScroll > l.geo.descClient, { geo: l?.geo ?? null, desc: l?.desc ?? null });
}

const isWorking = (status: string | null | undefined) => (status ?? '').startsWith('● Working');
const isIdle = (status: string | null | undefined) => (status ?? '').startsWith('○ Idle');

async function waitForReading(ok: (r: Reading) => boolean, timeout: number): Promise<{ met: boolean; reading: Reading; ms: number }> {
	const start = Date.now();
	let reading = await readWindow();
	while (!ok(reading)) {
		if (Date.now() - start > timeout) return { met: false, reading, ms: Date.now() - start };
		await browser.pause(500);
		reading = await readWindow();
	}
	return { met: true, reading, ms: Date.now() - start };
}

/** A webdriver click on an element by a CSS selector; false (and a fact) when it is not there or the click throws. */
async function clickSelector(selector: string): Promise<boolean> {
	try {
		const el = await browser.$(selector);
		if (!(await el.isExisting())) {
			fact('click', `${selector} is not there`, {});
			return false;
		}
		await el.click();
	} catch (e) {
		fact('click', `the webdriver click on ${selector} threw`, { error: String(e) });
		return false;
	}
	await browser.pause(300);
	return true;
}
const cssString = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
const clickTestId = (testid: string) => clickSelector(`[data-testid="${cssString(testid)}"]`);

async function openRootCalls(): Promise<unknown[]> {
	return (await readCapturedIpc()).filter((c) => c.cmd === OPEN_ROOT).map((c) => c.args);
}

// --- the run -------------------------------------------------------------------------------------

describe('要件122 ステージ2 gate (AC-122-11): the subagents of a remote session under its row in the Agents window', function () {
	this.timeout(600_000);
	let opened = false;
	let intercepted = false;
	let listed = false;
	let finished = false;
	let ex: Expect | null = null;
	let parentKey = '';

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		try {
			ex = readExpect();
		} catch (e) {
			judge('setup', 'the req122s2 fixtures are there (<base>/expect.json)', false, { base: BASE, error: String(e) });
			return;
		}
		const shown: Record<string, unknown> = { ...ex };
		delete shown.marker;
		fact('setup', 'the app is up with the req94s2b (ssh) + req122s2 fixtures (files in the shape Claude Code writes, on the remote side of the disposable sshd)', { expect: shown });
		const e = ex;
		judge('E', "the user's login shell in the user database is /bin/zsh (this Mac's default): sshd runs every command with it", e.seen.user_shell === '/bin/zsh', { user_shell: e.seen.user_shell });
		const ranUnder =
			VARIANT === 'zsh' || VARIANT === 'zsh-prefix'
				? e.seen.zsh_version !== '' && e.seen.bash_version === ''
				: VARIANT === 'sh'
					? e.seen.zsh_version === '' && e.seen.dollar0 === '/bin/sh'
					: e.seen.zsh_version === '' && e.seen.bash_version !== '' && e.seen.dollar0.endsWith('/bash');
		judge('E', `a command over the sshd runs under the variant's shell (${VARIANT})`, ranUnder, { seen: e.seen });
		judge('E', "over the sshd the remote's stat is the GNU form (%W = 0) in linux only, this Mac's BSD stat otherwise", LINUX ? /^\d+ \d+ 0$/.test(e.seen.stat_c) : e.seen.stat_c === 'not-gnu', { stat_c: e.seen.stat_c });
		const sshdConfig = fs.readFileSync(path.join(e.sshd_dir, 'sshd', 'sshd_config'), 'utf8');
		judge('E', 'the sshd listens on 127.0.0.1 only', sshdConfig.split('\n').includes('ListenAddress 127.0.0.1'));
		const settingsFile = path.join(e.app_home, '.config', 'vellis', 'settings.json');
		let hosts: unknown = null;
		try {
			hosts = (JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, unknown>)['agents.remoteHosts'];
		} catch {
			hosts = null;
		}
		judge('E', `the app's settings register exactly ${e.alias} as a remote host`, JSON.stringify(hosts) === JSON.stringify([e.alias]), { hosts });
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
	});
	after(async function () {
		if (!DEVICE) return;
		try {
			await setIpcBlock([]);
		} catch {
			/* the window may be gone */
		}
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails });
	});

	it('G0: the Agents window opens; the press of a row is intercepted', async () => {
		opened = await openAgentsWindow('G0');
		if (!opened) return;
		await installGateRecorder();
		try {
			await assertIpcInterceptionWorks();
			intercepted = true;
		} catch (err) {
			judge('G0', 'the IPC interception works in the Agents window', false, { error: String(err) });
			return;
		}
		await setIpcBlock([OPEN_ROOT]);
		await setIpcCapture([OPEN_ROOT]);
		judge('G0', `the IPC interception works in the Agents window (${OPEN_ROOT} is recorded, not run)`, intercepted);
	});

	it('L: the subagent lines under the remote parent row; the parent Working; the rows without subagents as before', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		if (!ex) throw new Error('no req122s2 fixtures');
		const e = ex;
		const [loop, writer, member, long] = e.subagents;
		const ok = (r: Reading) => {
			const p = rowNamed(r, e.parent.name);
			return p !== undefined && e.subagents.every((s) => findLine(p.subs, s.id) !== undefined);
		};
		const { met, reading, ms } = await waitForReading(ok, 75_000);
		const parent = rowNamed(reading, e.parent.name);
		const quiet = rowNamed(reading, e.quiet.name);
		const odd = rowNamed(reading, e.odd.name);
		fact('L', 'the commands run over the sshd so far', { runs: runs(e).map((x) => x.first.slice(0, 120)) });
		if (!judge('L', `the ${e.subagents.length} subagent lines are under ${e.parent.name}'s row within 75 s`, met, { ms, parent: rowBrief(parent), rows: reading.rows.map((x) => rowBrief(x)) })) return;
		listed = true;
		parentKey = parent!.key;
		judge('L', `${e.parent.name}'s row is a row of the remote machine ${e.alias}`, parent!.machine === e.alias && parent!.remote === 'true', { machine: parent!.machine, remote: parent!.remote });
		for (const want of e.subagents) {
			const line = findLine(parent!.subs, want.id)!;
			judge('L', `${want.agent_type}: its line shows the type, the description and the short model name`, line.type === want.agent_type && line.desc === want.description && line.model === want.model, { line: brief([line]), want });
			judge('L', `${want.agent_type}: ${want.team === null ? 'no team name' : `the team name "${want.team}"`}`, line.team === want.team, { team: line.team });
			judge('L', `${want.agent_type}: running (data-state=running, not faded) with an elapsed time`, line.state === 'running' && line.opacity === 1 && line.elapsed !== null, { state: line.state, opacity: line.opacity, status: line.status, elapsed: line.elapsed });
		}
		const top = parent!.subs.map((s) => s.id);
		judge('L', 'directly under the session: the loop-item, the team member, the long one (running, the oldest start first); the test-writer is not', JSON.stringify(top) === JSON.stringify([loop.id, member.id, long.id]), { top });
		const m = findLine(parent!.subs, member.id)!;
		judge('L', `the team member in the real shape: its name and its type are the same word (${member.agent_type}), its customAgentType (${member.custom_agent_type}) not shown`, m.team === member.agent_type && m.type === member.agent_type && m.desc === member.description && m.model === member.model && !m.text.includes(member.custom_agent_type ?? '\u0000'), { line: brief([m]), text: m.text });
		judge('L', 'the team member (no `finished`, spawnDepth 0) is running and directly under the session', m.state === 'running' && top.includes(member.id), { state: m.state });
		judgeLayout('W', reading, e, 'listed');
		const loopLine = findLine(parent!.subs, loop.id)!;
		judge('L', 'the test-writer (parentAgentId = the loop-item) is nested under the loop-item, which has its open mark', loopLine.children.map((c) => c.id).join() === writer.id && loopLine.expanded === 'true', { loop: brief([loopLine]) });
		judge('L', `${e.parent.name} (idle on the remote, with running subagents) is Working (契約7)`, isWorking(parent!.status), { status: parent!.status });
		judge('L', `${e.parent.name} has the open mark (aria-expanded true, "Hide subagents") and no count`, parent!.twisty?.expanded === 'true' && parent!.twisty?.label === 'Hide subagents' && parent!.count === null, { twisty: parent!.twisty, count: parent!.count });
		judge('L', `${e.quiet.name} (no subagents) is Idle, has no mark but its space, and no list (as before)`, quiet !== undefined && isIdle(quiet.status) && quiet.twisty === null && quiet.twistySpace && !quiet.hasList, { quiet: rowBrief(quiet) });
		judge('L', `${e.odd.name} (a sessionId not of the agreed form) is a row without subagents (no mark but its space, no list)`, odd !== undefined && odd.twisty === null && odd.twistySpace && !odd.hasList, { odd: rowBrief(odd) });
		judge('L', 'no +N button (agent-children-toggle) in the window', reading.childrenToggles === 0, { childrenToggles: reading.childrenToggles });
		fact('L', 'screenshot: the subagent lines of the remote row', { file: await shot(`req122s2-${VARIANT}-listed`) });
	});

	it('T: webdriver clicks on the open / folded marks fold and open the lines; the row is not pressed', async () => {
		if (!listed || !ex) throw new Error('the lines were not listed');
		const e = ex;
		const [loop, writer] = e.subagents;
		await clearCapturedIpc();
		judge('T', "a webdriver click on the parent row's mark", await clickTestId(`agent-twisty-${parentKey}`), { parentKey });
		let r = await readWindow();
		let p = rowNamed(r, e.parent.name);
		const countText = `· ${e.subagents.length} subagents`;
		judge('T', `folded: no subagent lines, the mark aria-expanded false ("Show subagents"), "${countText}" after the name`, p !== undefined && !p.hasList && p.subs.length === 0 && p.twisty?.expanded === 'false' && p.twisty?.label === 'Show subagents' && p.count === countText, { parent: rowBrief(p) });
		judge('T', 'folded: the parent row is still Working', isWorking(p?.status), { status: p?.status });
		fact('T', 'screenshot: the parent row folded', { file: await shot(`req122s2-${VARIANT}-folded`) });
		const before = subagentRuns(e).length;
		const read = await waitForRuns(e, before, 2);
		await browser.pause(1_500);
		r = await readWindow();
		p = rowNamed(r, e.parent.name);
		judge('T', 'still folded after the next read of the remote', read && p !== undefined && !p.hasList && p.count === countText, { read, parent: rowBrief(p) });

		judge('T', "a webdriver click on the parent row's mark again", await clickTestId(`agent-twisty-${parentKey}`));
		r = await readWindow();
		p = rowNamed(r, e.parent.name);
		judge('T', 'open again: the lines, the mark aria-expanded true, no count', p !== undefined && p.hasList && findLine(p.subs, writer.id) !== undefined && p.twisty?.expanded === 'true' && p.count === null, { parent: rowBrief(p) });

		judge('T', "a webdriver click on the loop-item's mark", await clickTestId(`subagent-twisty-${loop.id}`));
		r = await readWindow();
		p = rowNamed(r, e.parent.name);
		let l = p ? findLine(p.subs, loop.id) : undefined;
		judge('T', "the loop-item folded: the test-writer's line is gone, the loop-item's line stays", l !== undefined && l.expanded === 'false' && l.children.length === 0 && findLine(p!.subs, writer.id) === undefined, { parent: rowBrief(p) });
		judge('T', "a webdriver click on the loop-item's mark again", await clickTestId(`subagent-twisty-${loop.id}`));
		r = await readWindow();
		p = rowNamed(r, e.parent.name);
		l = p ? findLine(p.subs, loop.id) : undefined;
		judge('T', "the loop-item open again: the test-writer's line is back under it", l !== undefined && l.expanded === 'true' && l.children.map((c) => c.id).join() === writer.id, { parent: rowBrief(p) });
		const calls = await openRootCalls();
		judge('T', `the clicks on the marks were not a press of the row (no ${OPEN_ROOT}, the row not selected)`, calls.length === 0 && p?.selected === false, { calls, selected: p?.selected });
	});

	it('F: a remote meta.json rewritten with "finished": true makes its line finished and faded, after the running ones', async () => {
		if (!listed || !ex) throw new Error('the lines were not listed');
		const e = ex;
		const [loop, writer, member, long] = e.subagents;
		finish(e, loop.id);
		fact('F', 'the loop-item\'s meta.json on the remote was rewritten with "finished": true (a new file renamed over it)', { file: metaPath(e, loop.id), mtimeMs: fs.statSync(metaPath(e, loop.id)).mtimeMs });
		const { met, reading, ms } = await waitForReading((r) => findLine(rowNamed(r, e.parent.name)?.subs ?? [], loop.id)?.state === 'finished', CHANGE_TIMEOUT_MS);
		const p = rowNamed(reading, e.parent.name);
		const l = p ? findLine(p.subs, loop.id) : undefined;
		if (!judge('F', "within 45 s the loop-item's line is finished (data-state=finished)", met, { ms, parent: rowBrief(p) })) return;
		finished = true;
		judge('F', 'the finished line is drawn faded (computed opacity < 1)', l !== undefined && l.opacity < 1, { opacity: l?.opacity, status: l?.status, elapsed: l?.elapsed });
		if (LINUX) judge('F', 'linux (no creation time): the finished line has no elapsed time', l !== undefined && l.elapsed === null, { elapsed: l?.elapsed });
		else judge('F', 'the finished line has the time it took', l !== undefined && l.elapsed !== null, { elapsed: l?.elapsed });
		judge('F', 'directly under the session: the running team member and long one first, then the finished loop-item', JSON.stringify(p!.subs.map((s) => s.id)) === JSON.stringify([member.id, long.id, loop.id]), { top: p!.subs.map((s) => s.id) });
		const w = findLine(p!.subs, writer.id);
		judge('F', 'the test-writer is still shown and running', w?.state === 'running', { writer: w ? brief([w]) : null });
		judge('F', 'the parent row is still Working (the test-writer, the team member and the long one run)', isWorking(p!.status), { status: p!.status });
		judgeLayout('W', reading, e, 'with a finished line');
		fact('F', 'screenshot: the loop-item finished', { file: await shot(`req122s2-${VARIANT}-finished`) });
	});

	it('G: a finished line stays within 3 minutes of its meta.json time and is gone after', async () => {
		if (!finished || !ex) throw new Error('the loop-item did not finish');
		const e = ex;
		const [loop, , member, long] = e.subagents;
		const m120 = setBack(metaPath(e, loop.id), 120_000);
		const from = subagentRuns(e).length;
		fact('G', "the loop-item's meta.json time set 2 min back", { mtimeMs: m120 });
		const read = await waitForRuns(e, from, 2);
		await browser.pause(1_500);
		let p = rowNamed(await readWindow(), e.parent.name);
		judge('G', 'about 2 min 20 s after it finished (two more reads of the remote), the line is still there (finished)', read && findLine(p?.subs ?? [], loop.id)?.state === 'finished', { read, parent: rowBrief(p) });
		const m240 = setBack(metaPath(e, loop.id), 240_000);
		fact('G', "the loop-item's meta.json time set 4 min back", { mtimeMs: m240 });
		const { met, reading, ms } = await waitForReading((x) => {
			const pp = rowNamed(x, e.parent.name);
			return pp !== undefined && findLine(pp.subs, loop.id) === undefined;
		}, CHANGE_TIMEOUT_MS);
		p = rowNamed(reading, e.parent.name);
		judge('G', 'more than 3 min after it finished, the line is gone within 45 s', met, { ms, parent: rowBrief(p) });
		judge('G', 'the team member and the long one are still shown and running', [member, long].every((s) => findLine(p?.subs ?? [], s.id)?.state === 'running'), { parent: rowBrief(p) });
		judge('G', 'the parent row is still Working', isWorking(p?.status), { status: p?.status });
	});

	it('S: running ones whose conversation record is 31 min old turn "stalled?"; the parent with none running is Idle', async () => {
		if (!listed || !ex) throw new Error('the lines were not listed');
		const e = ex;
		const [, writer, member, long] = e.subagents;
		const runningOnes = [writer, member, long];
		for (const s of runningOnes) fact('S', `${s.agent_type}'s jsonl time on the remote set 31 min back`, { mtimeMs: setBack(jsonlPath(e, s.id), 31 * 60_000) });
		const { met, reading, ms } = await waitForReading((r) => {
			const p = rowNamed(r, e.parent.name);
			return p !== undefined && runningOnes.every((s) => findLine(p.subs, s.id)?.state === 'stalled');
		}, CHANGE_TIMEOUT_MS);
		const p = rowNamed(reading, e.parent.name);
		judge('S', 'within 45 s the test-writer, the team member and the long one are "stalled?" (data-state=stalled)', met, { ms, parent: rowBrief(p) });
		const idle = await waitForReading((r) => isIdle(rowNamed(r, e.parent.name)?.status), CHANGE_TIMEOUT_MS);
		judge('S', 'the parent row (idle, only stalled subagents) is Idle again (契約7: stalled ones are not counted)', idle.met, { ms: idle.ms, status: rowNamed(idle.reading, e.parent.name)?.status });
		fact('S', 'screenshot: stalled', { file: await shot(`req122s2-${VARIANT}-stalled`) });
	});

	it('P: a press on a subagent line is the same call as a press on the parent row', async () => {
		if (!listed || !ex || !intercepted) throw new Error('the lines were not listed or the IPC is not intercepted');
		const e = ex;
		const [, writer, member] = e.subagents;
		await clearCapturedIpc();
		judge('P', "a webdriver click on the parent row's own button", await clickSelector(`li[data-testid="${cssString(`agent-row-${parentKey}`)}"] > button.agent-main`));
		const onRow = await openRootCalls();
		fact('P', `the ${OPEN_ROOT} calls of the press on the row`, { calls: onRow });
		judge('P', `the press on the parent row is one ${OPEN_ROOT} with its key`, onRow.length === 1 && JSON.stringify(onRow[0]) === JSON.stringify({ key: parentKey }), { calls: onRow, parentKey });
		for (const s of [member, writer]) {
			await clearCapturedIpc();
			judge('P', `a webdriver click on the ${s.agent_type} line`, await clickTestId(`subagent-row-${s.id}`));
			const onLine = await openRootCalls();
			judge('P', `the press on the ${s.agent_type} line is the same one call as the press on the parent row (契約8)`, onLine.length === 1 && JSON.stringify(onLine) === JSON.stringify(onRow), { calls: onLine, onRow });
		}
		await clearCapturedIpc();
	});

	it('X: the parent leaves the list: its row and its subagent lines go, and its session is no longer asked for', async () => {
		if (!listed || !ex) throw new Error('the lines were not listed');
		const e = ex;
		fs.copyFileSync(e.remote_without_parent, `${e.remote_json}.tmp`);
		fs.renameSync(`${e.remote_json}.tmp`, e.remote_json);
		const from = subagentRuns(e).length;
		fact('X', "the fake claude's list on the remote no longer has r122-parent", {});
		const { met, reading, ms } = await waitForReading((r) => rowNamed(r, e.parent.name) === undefined && r.subagentRowsInDocument === 0, CHANGE_TIMEOUT_MS);
		judge('X', `within 45 s ${e.parent.name}'s row is gone and no subagent line is left anywhere in the window`, met, { ms, rows: reading.rows.map((x) => rowBrief(x)), subagentRows: reading.subagentRowsInDocument });
		judge('X', `${e.quiet.name} and ${e.odd.name} are still there`, rowNamed(reading, e.quiet.name) !== undefined && rowNamed(reading, e.odd.name) !== undefined, { rows: reading.rows.map((x) => x.name) });
		const read = await waitForRuns(e, from, 2);
		const after = subagentRuns(e).slice(from + 1);
		judge('X', "the subagents commands after the parent left do not ask for its session id (the quiet one's still)", read && after.length > 0 && after.every((x) => !(idsOf(x.first) ?? []).includes(e.parent.session_id) && (idsOf(x.first) ?? []).includes(e.quiet.session_id)), { read, firsts: after.map((x) => x.first) });
	});

	it('C: only the fixed commands run on the remote', function () {
		if (!ex) throw new Error('no req122s2 fixtures');
		const e = ex;
		const all = runs(e);
		const sub = all.filter((x) => x.first.startsWith(SUBAGENTS_FIRST));
		const body = sourceBody();
		const bodySha = body === null ? null : sha256(body);
		fact('C', 'the commands run over the sshd', { total: all.length, subagents: sub.length, bodyFromSource: bodySha !== null });
		judge('C', 'the subagents command ran on the remote (at least once per read)', sub.length > 0, { subagents: sub.length });
		judge('C', 'every subagents command has, after its first line, the one body of the source (REMOTE_SUBAGENTS_BODY: the same text every time)', bodySha !== null && sub.length > 0 && sub.every((x) => x.rest === bodySha), { bodySha, seen: [...new Set(sub.map((x) => x.rest))] });
		const okIds = new Set([e.parent.session_id, e.quiet.session_id]);
		const badFirst = sub.filter((x) => {
			const ids = idsOf(x.first);
			return ids === null || ids.length === 0 || ids.some((id) => !/^[A-Za-z0-9_-]{1,120}$/.test(id) || !okIds.has(id));
		});
		judge('C', "every subagents command's first line is vl_sids='<ids>' of the agreed form, only the listed sessions' ids (never r122-odd's)", badFirst.length === 0, { bad: badFirst.map((x) => x.first) });
		judge('C', 'while r122-parent was listed, its and r122-quiet\'s ids were asked for together', sub.some((x) => JSON.stringify(idsOf(x.first)) === JSON.stringify([e.parent.session_id, e.quiet.session_id])), { firsts: [...new Set(sub.map((x) => x.first))] });
		const cmdTexts: Array<{ file: string; first: string; text: string }> = fs.readdirSync(e.cmds).map((f) => {
			const text = fs.readFileSync(path.join(e.cmds, f), 'utf8');
			return { file: f, first: text.split('\n')[0] ?? '', text };
		});
		const others = cmdTexts.filter((t) => !t.first.startsWith(SUBAGENTS_FIRST));
		fact('C', 'the other commands run over the sshd (first line, how many times)', { others: others.map((t) => ({ first: t.first.slice(0, 80), times: all.filter((x) => x.all === t.file).length })) });
		const naming = others.filter((t) => t.text.includes('subagents') || t.text.includes('.meta.json'));
		judge('C', 'no other command names the subagents folders or a meta.json', naming.length === 0, { naming: naming.map((t) => t.first.slice(0, 80)) });
		judge('C', "r122-odd's session id is in no command, and nothing it holds ran (no r122s2-pwned on the remote)", cmdTexts.every((t) => !t.text.includes('r122s2-pwned')) && !fs.existsSync(e.pwned), { pwned: fs.existsSync(e.pwned) });
	});

	it('M: the conversation records reach neither the screen nor any record outside the remote', function () {
		if (!ex) throw new Error('no req122s2 fixtures');
		const e = ex;
		const m = e.marker;
		const onScreen = [...texts].filter((t) => t.includes(m)).length;
		judge('M', `the marker of the remote jsonl is on none of the ${texts.size} screens read`, texts.size > 0 && onScreen === 0, { screens: texts.size, found: onScreen });
		const appLog = path.join(SHOTS_DIR, `req122s2-${VARIANT}-app.log`);
		const files: Array<[string, string]> = [
			['the app log', appLog],
			["the fake claude's calls log", e.calls],
			['the runs log', e.runs],
			['this report so far', path.join(SHOTS_DIR, REPORT)],
		];
		for (const [what, file] of files) {
			const there = fs.existsSync(file);
			judge('M', `the marker is not in ${what}`, there && !fs.readFileSync(file).includes(m), { file, there });
		}
		const inCmds = filesHolding(e.cmds, m);
		judge('M', 'the marker is in no command run over the sshd', inCmds.length === 0, { found: inCmds });
		const inHome = filesHolding(e.app_home, m);
		judge('M', "the marker is in no file of the app's home (This Mac's side)", inHome.length === 0, { found: inHome });
	});

	it("R: the remote's home is as it was (no file added or removed; only the meta.json the gate rewrote changed)", function () {
		if (!ex) throw new Error('no req122s2 fixtures');
		const e = ex;
		const beforeList = readListing(path.join(e.base, 'rhome.list'));
		const now = listing(e.rhome);
		const added = [...now.keys()].filter((k) => !beforeList.has(k));
		const removed = [...beforeList.keys()].filter((k) => !now.has(k));
		const rewritten = `./${path.relative(e.rhome, metaPath(e, e.subagents[0].id))}`;
		const changed = [...now.keys()].filter((k) => beforeList.has(k) && beforeList.get(k) !== now.get(k) && k !== rewritten);
		judge('R', "no file or folder was added to or removed from the remote's home", added.length === 0 && removed.length === 0, { added, removed, entries: now.size });
		judge('R', "no file of the remote's home changed but the loop-item's meta.json (rewritten by the gate)", changed.length === 0, { changed, rewritten });
	});

	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails, mutation: VARIANT === 'zsh-prefix' });
		if (fails.length > 0) throw new Error(`req122s2 gate (${VARIANT}): ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
