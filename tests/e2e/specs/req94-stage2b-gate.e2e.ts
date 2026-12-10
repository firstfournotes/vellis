import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { invokeFromPage, report, shot, waitForAppMounted } from '../gate-helpers';

/**
 * 要件94 ステージ2b (契約16: root ごとの組) — the device check of AC-94-28 against the live webviews of a
 * webdriver build on a real screen (docs/requirements/req-94.md「段階2b: root ごとの組」, 契約15 for the remote).
 * No operator and no real input: the Agents window is opened by AX (Window ▸ Agents, `axtool menupress`) when
 * its item is unchecked, and by the command the StatusBar's count calls (`agents_show_window`, never hides)
 * in any case; the spec then switches the webdriver session to the window labelled `agents`.
 *
 * Fixtures (scripts/gate-device/req94s2b-fixtures.sh, made by run-gate-spec.sh req94s2b in a throwaway home):
 * a real git repository `~/w/product-vellis` with a worktree `~/w/product-vellis/.claude/worktrees/req95`
 * (git worktree add), another repository `~/w/office`, a folder outside git `~/plain/scratch`, and a fake
 * `claude` in `~/.local/bin` whose `claude agents --json` lists sessions in them (some `waiting`, one without
 * a cwd). The sessions with a pid name `sleep` processes in a session of their own whose parent is launchd,
 * so their place is Other; the ones without a pid are Background (契約4). The expected paths and pids are in
 * `<home>/.req94s2b/expect.json`.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req94s2b-report.jsonl`; `pass` true /
 * false, a line without `pass` is a fact):
 *  main
 *   - M1  the Agents window opens (Window ▸ Agents by AX, `agents_show_window`); This Mac is the first machine;
 *         the fake claude was asked (the app found it in the home's ~/.local/bin)
 *   - M2  This Mac → root groups: `product-vellis (2 · 1 waiting)` holds the repository's row AND the
 *         worktree's row (no group of its own for the worktree), `office (1)`, `scratch (1)` (the folder outside
 *         git is its own root), `Other (n · k waiting)` with the row without a cwd; in that order and Other
 *         last; over every group of This Mac: the waiting roots first, then by name (case ignored), the count
 *         in each heading = the rows shown, a parent-folder hint exactly when two roots share a name; the
 *         heading's `title` (shown on hover) is the root's path written with `~`
 *   - M3  the place column starts with the place's name: the pid rows (parent launchd) `Other`, the rows
 *         without a pid `Background`
 *   - M4  pressing the product-vellis heading folds it (aria-expanded=false, its rows gone, the heading's
 *         count and waiting count stay, the other roots stay open, still folded after the next refreshes);
 *         pressing it again opens it (both rows back); pressed once more it ends folded and the window's Web
 *         Storage (`vellis.agents.collapsed-roots`) holds ["This Mac", <the repository's path>]
 *  restart (the same home: VELLIS_GATE_HOME)
 *   - R1  after the restart the Agents window shows product-vellis folded (no rows, the heading with its
 *         counts) and office / scratch / Other open with their rows
 *  ssh (the disposable sshd as the remote machine `vellis-e2e`, agents.remoteHosts in settings.json)
 *   - S1  the remote machine is listed after This Mac with the `ssh` badge and no Connecting / Can't note
 *   - S2  under it: `product-vellis (2 · 1 waiting)` (the repository and its worktree, one group), `x (1)` for
 *         the cwd `~/.claude/x` (a `.git` file there points into product-vellis, but nothing under the remote
 *         home's .claude is looked at, so the root is the cwd itself: 契約12), `Other (1)` last; the remote's
 *         rows are not under This Mac; the place column starts with the place's name (`Other`, `Background`)
 *   - S3  a remote heading folds and opens; the fold is kept under the remote's name
 *  - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Build and run (no screen lock; the terminal needs no Accessibility permission unless the AX press of
 * Window ▸ Agents is wanted — without it the gate notes it and uses the command):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate94s2b
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate94s2b VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   VELLIS_GATE_HOME=<tmp> VELLIS_GATE_QUIT_WAIT=15 scripts/gate-device/run-gate-spec.sh req94s2b main
 *   VELLIS_GATE_HOME=<tmp> scripts/gate-device/run-gate-spec.sh req94s2b restart
 *   scripts/gate-device/run-gate-spec.sh req94s2b ssh
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`.) Runs only under that script
 * (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const FX_HOME = process.env.VELLIS_GATE_REQ94S2B_HOME ?? '';
const SSH_ALIAS = process.env.VELLIS_E2E_SSH_ALIAS ?? 'vellis-e2e';
const REPORT = 'req94s2b-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';

const AGENTS_LABEL = 'agents';
const THIS_MAC = 'This Mac';
const COLLAPSED_KEY = 'vellis.agents.collapsed-roots';
const DOT = '·';

interface Expect {
	home: string;
	variant: string;
	port: string;
	product_vellis: string;
	worktree: string;
	office: string;
	scratch: string;
	claude_x: string;
	pids: { main: number; office: number; scratch: number };
}

function readExpect(): Expect {
	return JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req94s2b', 'expect.json'), 'utf8')) as Expect;
}

/** `path` written with `~` for the fixtures' home (the home of the app and of the remote). */
function tilde(abs: string, home: string): string {
	if (abs === home) return '~';
	return abs.startsWith(`${home}/`) ? `~${abs.slice(home.length)}` : abs;
}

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

// --- AX: Window ▸ Agents -------------------------------------------------------------------------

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

// --- the Agents window ---------------------------------------------------------------------------

/**
 * Show the Agents window (AX press of Window ▸ Agents when it is unchecked, then `agents_show_window` from the
 * document window, which only ever shows it) and switch the session to it. Returns whether it worked.
 */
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

interface RowFacts {
	key: string;
	name: string | null;
	place: string | null;
	cwd: string | null;
	status: string | null;
}
interface RootFacts {
	title: string | null;
	hint: string | null;
	path: string | null;
	expanded: string | null;
	hasList: boolean;
	rows: RowFacts[];
}
interface MachineFacts {
	name: string | null;
	remote: boolean;
	ssh: boolean;
	note: string | null;
	reason: string | null;
	empty: boolean;
	roots: RootFacts[];
}
interface WindowFacts {
	failure: string | null;
	machines: MachineFacts[];
}

/** What the Agents window shows: machines → root groups → rows, as the DOM has them. */
async function readWindow(): Promise<WindowFacts> {
	return browser.execute(() => {
		const text = (el: Element | null | undefined): string | null => (el ? (el.textContent ?? '').trim() : null);
		const machines = Array.from(document.querySelectorAll('[data-testid="agents-machine"]')).map((m) => ({
			name: m.getAttribute('data-machine'),
			remote: m.getAttribute('data-remote') === 'true',
			ssh: m.querySelector('[data-testid="agents-machine-ssh"]') !== null,
			note: text(m.querySelector('[data-testid="agents-machine-note"]')),
			reason: text(m.querySelector('[data-testid="agents-machine-reason"]')),
			empty: m.querySelector('[data-testid="agents-empty"]') !== null,
			roots: Array.from(m.querySelectorAll('[data-testid="agents-root"]')).map((r) => {
				const heading = r.querySelector('[data-testid="agents-root-heading"]');
				return {
					title: text(r.querySelector('[data-testid="agents-root-title"]')),
					hint: text(r.querySelector('[data-testid="agents-root-hint"]')),
					path: heading?.getAttribute('title') ?? null,
					expanded: heading?.getAttribute('aria-expanded') ?? null,
					hasList: r.querySelector('ul.agents-rows') !== null,
					rows: Array.from(r.querySelectorAll('ul.agents-rows > li.agent-row')).map((li) => ({
						key: (li.getAttribute('data-testid') ?? '').replace(/^agent-row-/, ''),
						name: text(li.querySelector('.agent-name')),
						place: text(li.querySelector('.agent-place')),
						cwd: text(li.querySelector('.agent-cwd')),
						status: text(li.querySelector('.agent-status')),
					})),
				};
			}),
		}));
		return { failure: text(document.querySelector('[data-testid="agents-failure"]')), machines };
	});
}

/** Poll the window until `ok` holds (or the time is up); the last facts either way. */
async function waitForWindow(ok: (w: WindowFacts) => boolean, timeout: number): Promise<{ met: boolean; facts: WindowFacts }> {
	const start = Date.now();
	let facts = await readWindow();
	while (!ok(facts)) {
		if (Date.now() - start > timeout) return { met: false, facts };
		await browser.pause(500);
		facts = await readWindow();
	}
	return { met: true, facts };
}

const machineOf = (w: WindowFacts, name: string): MachineFacts | undefined => w.machines.find((m) => m.name === name);
const rootByPath = (m: MachineFacts | undefined, p: string): RootFacts | undefined => m?.roots.find((r) => r.path === p);
const otherRoot = (m: MachineFacts | undefined): RootFacts | undefined => m?.roots.find((r) => r.path === null && (r.title ?? '').startsWith('Other ('));

/** `name (n)` / `name (n · k waiting)` → its parts (null when the heading has another shape). */
function parseHeading(title: string | null): { name: string; count: number; waiting: number } | null {
	const m = /^(.*) \((\d+)(?: · (\d+) waiting)?\)$/.exec(title ?? '');
	if (!m) return null;
	return { name: m[1]!, count: Number(m[2]), waiting: m[3] ? Number(m[3]) : 0 };
}

/** The rules of 契約16 over every root of one machine (the heads of the judgements of M2 / S2). */
function machineRules(gate: string, m: MachineFacts): void {
	const parsed = m.roots.map((r) => ({ r, h: parseHeading(r.title) }));
	judge(gate, `${m.name}: every heading reads "name (n)" or "name (n · k waiting)"`, parsed.every((p) => p.h !== null), { titles: m.roots.map((r) => r.title) });
	const open = parsed.filter((p) => p.r.expanded === 'true');
	judge(
		gate,
		`${m.name}: in every open root the count of its heading is the number of rows shown, and the waiting count the rows marked ◆`,
		open.every((p) => p.h !== null && p.h.count === p.r.rows.length && p.h.waiting === p.r.rows.filter((row) => (row.status ?? '').startsWith('◆')).length),
		{ open: open.map((p) => ({ title: p.r.title, rows: p.r.rows.length, waitingRows: p.r.rows.filter((row) => (row.status ?? '').startsWith('◆')).length })) },
	);
	const named = parsed.filter((p) => p.r.path !== null);
	const other = parsed.filter((p) => p.r.path === null);
	judge(gate, `${m.name}: at most one Other, and it is the last root`, other.length <= 1 && (other.length === 0 || parsed[parsed.length - 1] === other[0]), { titles: m.roots.map((r) => r.title) });
	const waitingFlags = named.map((p) => (p.h?.waiting ?? 0) > 0);
	const firstNotWaiting = waitingFlags.indexOf(false);
	const waitingFirst = firstNotWaiting === -1 || waitingFlags.slice(firstNotWaiting).every((w) => !w);
	judge(gate, `${m.name}: the roots with a waiting row come first`, waitingFirst, { order: named.map((p) => p.r.title) });
	const byName = (list: typeof named) => list.every((p, i) => i === 0 || (list[i - 1]!.h?.name ?? '').toLowerCase() <= (p.h?.name ?? '').toLowerCase());
	judge(
		gate,
		`${m.name}: within the waiting roots and within the rest, by name (case ignored)`,
		byName(named.filter((p) => (p.h?.waiting ?? 0) > 0)) && byName(named.filter((p) => (p.h?.waiting ?? 0) === 0)),
		{ order: named.map((p) => p.r.title) },
	);
	const hintOk = named.every((p) => {
		const shared = named.filter((q) => q.h?.name === p.h?.name).length > 1;
		return shared ? p.r.hint !== null && p.r.hint !== '' : p.r.hint === null;
	});
	judge(gate, `${m.name}: a root shows its parent folder only when another root of the machine has the same name`, hintOk, {
		roots: named.map((p) => ({ title: p.r.title, hint: p.r.hint, path: p.r.path })),
	});
	judge(gate, `${m.name}: Other has no hover path`, other.every((p) => p.r.path === null && p.r.hint === null), {});
}

/** Press the heading of a root (webdriver's click; the page's click when that throws). */
async function pressHeading(machine: string, rootPath: string | null): Promise<string> {
	const index = await browser.execute(
		(mName, p) => {
			const all = Array.from(document.querySelectorAll('[data-testid="agents-root-heading"]'));
			return all.findIndex((h) => {
				const m = h.closest('[data-testid="agents-machine"]');
				if (!m || m.getAttribute('data-machine') !== mName) return false;
				if (p === null) return h.getAttribute('title') === null && (h.textContent ?? '').trim().startsWith('Other (');
				return h.getAttribute('title') === p;
			});
		},
		machine,
		rootPath,
	);
	if (index < 0) throw new Error(`no heading for ${machine} / ${rootPath}`);
	try {
		const headings = await browser.$$('[data-testid="agents-root-heading"]');
		await headings[index]!.click();
		return 'webdriver click';
	} catch (e) {
		await browser.execute((i) => {
			(document.querySelectorAll('[data-testid="agents-root-heading"]')[i] as HTMLElement).click();
		}, index);
		return `page click (webdriver click threw: ${String(e)})`;
	}
}

async function collapsedRecord(): Promise<unknown> {
	return browser.execute((k) => {
		try {
			const raw = localStorage.getItem(k);
			return raw === null ? null : (JSON.parse(raw) as unknown);
		} catch (e) {
			return `unreadable: ${String(e)}`;
		}
	}, COLLAPSED_KEY);
}
const recordHas = (record: unknown, machine: string, root: string): boolean =>
	Array.isArray(record) && record.some((e) => Array.isArray(e) && e[0] === machine && e[1] === root);

function calls(side: 'local' | 'remote'): number {
	try {
		return fs
			.readFileSync(path.join(FX_HOME, '.req94s2b', 'calls.log'), 'utf8')
			.split('\n')
			.filter((l) => l.split(' ')[1] === side && l.includes('agents --json')).length;
	} catch {
		return 0;
	}
}

/** A place column that starts with `name`, then nothing or ` · <more>`. */
const placeIs = (text: string | null, name: string): boolean => text === name || (text ?? '').startsWith(`${name} ${DOT} `);

// --- This Mac (main / restart) -----------------------------------------------------------------

interface Local {
	ex: Expect;
	pv: string;
	office: string;
	scratch: string;
	keys: { main: string; wt: string; office: string; scratch: string; nocwd: string };
}
function local(ex: Expect): Local {
	return {
		ex,
		pv: tilde(ex.product_vellis, ex.home),
		office: tilde(ex.office, ex.home),
		scratch: tilde(ex.scratch, ex.home),
		keys: {
			main: `pid:${ex.pids.main}`,
			wt: 'session:s2b-wt',
			office: `pid:${ex.pids.office}`,
			scratch: `pid:${ex.pids.scratch}`,
			nocwd: 'session:s2b-nocwd',
		},
	};
}
const PV_TITLE = 'product-vellis (2 · 1 waiting)';

/** This Mac shows the four roots of the fixtures with their full counts (product-vellis open or folded). */
function localReady(L: Local, pvFolded: boolean | null) {
	return (w: WindowFacts): boolean => {
		const m = machineOf(w, THIS_MAC);
		const pv = rootByPath(m, L.pv);
		const other = otherRoot(m);
		const pvOk = pv?.title === PV_TITLE && (pvFolded === null || (pv.expanded === 'false') === pvFolded);
		return (
			pvOk &&
			rootByPath(m, L.office)?.title === 'office (1)' &&
			rootByPath(m, L.scratch)?.title === 'scratch (1)' &&
			(other?.rows.some((r) => r.key === L.keys.nocwd) ?? false)
		);
	};
}

async function gateMainGroups(L: Local, reopened = false): Promise<void> {
	const { met, facts } = await waitForWindow(localReady(L, null), 45_000);
	judge('M2', 'This Mac lists the fixtures’ roots within 45 s: product-vellis (2 · 1 waiting), office (1), scratch (1), Other with the row without a cwd', met, { facts });
	judge('M1', 'This Mac is the first machine', facts.machines[0]?.name === THIS_MAC && facts.machines[0]?.remote === false, { machines: facts.machines.map((m) => m.name) });
	judge('M1', 'no failure line (Claude Code was found: the fake in ~/.local/bin)', facts.failure === null, { failure: facts.failure });
	judge('M1', 'the fake claude was asked for `agents --json` on This Mac', calls('local') > 0, { calls: calls('local') });
	const m = machineOf(facts, THIS_MAC);
	if (!m) return;
	const pv = rootByPath(m, L.pv);
	const office = rootByPath(m, L.office);
	const scratch = rootByPath(m, L.scratch);
	const other = otherRoot(m);
	if (pv && pv.expanded === 'false' && !reopened) {
		fact('M2', 'product-vellis was folded at the start (a home reused from an earlier run); it is opened first', {});
		await pressHeading(THIS_MAC, L.pv);
		await browser.pause(800);
		return gateMainGroups(L, true);
	}
	judge('M2', `the repository and its worktree are ONE group: ${PV_TITLE} with the repository's row and the worktree's row`, pv?.title === PV_TITLE && JSON.stringify((pv?.rows ?? []).map((r) => r.key).sort()) === JSON.stringify([L.keys.main, L.keys.wt].sort()), { pv });
	judge('M2', 'no group of its own for the worktree (.claude/worktrees/req95)', !m.roots.some((r) => r.path === tilde(L.ex.worktree, L.ex.home) || (r.title ?? '').startsWith('req95 (')), { titles: m.roots.map((r) => r.title) });
	judge('M2', 'office (1) holds the office row; scratch (1), the folder outside git, holds its row', office?.title === 'office (1)' && office.rows.map((r) => r.key).join() === L.keys.office && scratch?.title === 'scratch (1)' && scratch.rows.map((r) => r.key).join() === L.keys.scratch, { office, scratch });
	judge('M2', 'the row without a cwd is under Other', other?.rows.some((r) => r.key === L.keys.nocwd) === true, { other });
	const idx = (r: RootFacts | undefined) => (r ? m.roots.indexOf(r) : -1);
	judge(
		'M2',
		'the order: product-vellis (waiting) → office → scratch → Other (last)',
		idx(pv) >= 0 && idx(pv) < idx(office) && idx(office) < idx(scratch) && idx(scratch) < idx(other) && idx(other) === m.roots.length - 1,
		{ titles: m.roots.map((r) => r.title) },
	);
	judge(
		'M2',
		'the heading’s title (hover) is the root’s path with ~: ~/w/product-vellis, ~/w/office, ~/plain/scratch',
		pv?.path === '~/w/product-vellis' && office?.path === '~/w/office' && scratch?.path === '~/plain/scratch',
		{ paths: [pv?.path, office?.path, scratch?.path] },
	);
	judge('M2', 'the hint of product-vellis is ~/w when another product-vellis root is listed, none otherwise', m.roots.filter((r) => parseHeading(r.title)?.name === 'product-vellis').length > 1 ? pv?.hint === '~/w' : pv?.hint === null, {
		productVellisRoots: m.roots.filter((r) => parseHeading(r.title)?.name === 'product-vellis').map((r) => ({ title: r.title, hint: r.hint, path: r.path })),
	});
	machineRules('M2', m);
	const row = (key: string) => m.roots.flatMap((r) => r.rows).find((r) => r.key === key);
	judge(
		'M3',
		'the place column starts with the place’s name: the pid rows (parent launchd) Other, the rows without a pid Background',
		placeIs(row(L.keys.main)?.place ?? null, 'Other') &&
			placeIs(row(L.keys.office)?.place ?? null, 'Other') &&
			placeIs(row(L.keys.scratch)?.place ?? null, 'Other') &&
			row(L.keys.wt)?.place === 'Background' &&
			row(L.keys.nocwd)?.place === 'Background',
		{ places: Object.fromEntries(Object.entries(L.keys).map(([k, key]) => [k, row(key)?.place ?? null])) },
	);
	fact('M3', 'the rows of the fixtures as shown', { rows: Object.values(L.keys).map((key) => row(key) ?? { key, missing: true }) });
	fact('M2', 'screenshot of the Agents window', { file: await shot('req94s2b-main-groups') });
}

async function gateMainFold(L: Local): Promise<void> {
	const how1 = await pressHeading(THIS_MAC, L.pv);
	let w = (await waitForWindow((f) => rootByPath(machineOf(f, THIS_MAC), L.pv)?.expanded === 'false', 5_000)).facts;
	let m = machineOf(w, THIS_MAC);
	let pv = rootByPath(m, L.pv);
	judge(
		'M4',
		'pressing the product-vellis heading folds it: aria-expanded=false, no rows, the heading still reads product-vellis (2 · 1 waiting)',
		pv?.expanded === 'false' && !pv.hasList && pv.rows.length === 0 && pv.title === PV_TITLE,
		{ how: how1, pv },
	);
	judge(
		'M4',
		'the other roots stay open with their rows',
		[L.office, L.scratch].every((p) => rootByPath(m, p)?.expanded === 'true' && (rootByPath(m, p)?.rows.length ?? 0) === 1) && otherRoot(m)?.expanded === 'true',
		{ titles: m?.roots.map((r) => [r.title, r.expanded]) },
	);
	judge('M4', 'the rows of product-vellis are not anywhere in the window while folded', !(m?.roots ?? []).some((r) => r.rows.some((row) => row.key === L.keys.main || row.key === L.keys.wt)), {});
	fact('M4', 'screenshot with product-vellis folded', { file: await shot('req94s2b-main-folded') });
	await browser.pause(4500); // two refreshes of This Mac (2 s while the window is shown)
	w = await readWindow();
	pv = rootByPath(machineOf(w, THIS_MAC), L.pv);
	judge('M4', 'still folded, with its counts, after the list was taken again', pv?.expanded === 'false' && pv.rows.length === 0 && pv.title === PV_TITLE, { pv });

	const how2 = await pressHeading(THIS_MAC, L.pv);
	w = (await waitForWindow((f) => rootByPath(machineOf(f, THIS_MAC), L.pv)?.expanded === 'true', 5_000)).facts;
	pv = rootByPath(machineOf(w, THIS_MAC), L.pv);
	judge(
		'M4',
		'pressing it again opens it: aria-expanded=true and both rows (the repository’s and the worktree’s) are back',
		pv?.expanded === 'true' && JSON.stringify(pv.rows.map((r) => r.key).sort()) === JSON.stringify([L.keys.main, L.keys.wt].sort()),
		{ how: how2, pv },
	);
	judge('M4', 'opened, the record no longer holds product-vellis', !recordHas(await collapsedRecord(), THIS_MAC, L.ex.product_vellis), { record: await collapsedRecord() });

	await pressHeading(THIS_MAC, L.pv);
	w = (await waitForWindow((f) => rootByPath(machineOf(f, THIS_MAC), L.pv)?.expanded === 'false', 5_000)).facts;
	pv = rootByPath(machineOf(w, THIS_MAC), L.pv);
	const record = await collapsedRecord();
	judge('M4', 'pressed once more it ends folded', pv?.expanded === 'false' && pv.rows.length === 0, { pv });
	judge(
		'M4',
		`the window's Web Storage (${COLLAPSED_KEY}) holds ["This Mac", <the repository's path>] and none of the open roots`,
		recordHas(record, THIS_MAC, L.ex.product_vellis) && ![L.ex.office, L.ex.scratch].some((p) => recordHas(record, THIS_MAC, p)),
		{ record },
	);
	await browser.pause(2000); // let WebKit write the storage out before the run ends
}

async function gateRestart(L: Local): Promise<void> {
	const { met, facts } = await waitForWindow(localReady(L, true), 45_000);
	judge('R1', 'after the restart This Mac lists the fixtures’ roots with product-vellis folded (within 45 s)', met, { facts });
	const m = machineOf(facts, THIS_MAC);
	const pv = rootByPath(m, L.pv);
	judge('R1', 'product-vellis is still folded: aria-expanded=false, no rows, the heading product-vellis (2 · 1 waiting)', pv?.expanded === 'false' && !pv.hasList && pv.rows.length === 0 && pv.title === PV_TITLE, { pv });
	judge(
		'R1',
		'office, scratch and Other are open with their rows',
		rootByPath(m, L.office)?.expanded === 'true' &&
			rootByPath(m, L.office)?.rows.map((r) => r.key).join() === L.keys.office &&
			rootByPath(m, L.scratch)?.expanded === 'true' &&
			rootByPath(m, L.scratch)?.rows.map((r) => r.key).join() === L.keys.scratch &&
			otherRoot(m)?.expanded === 'true' &&
			(otherRoot(m)?.rows.some((r) => r.key === L.keys.nocwd) ?? false),
		{ roots: m?.roots.map((r) => ({ title: r.title, expanded: r.expanded, rows: r.rows.map((x) => x.key) })) },
	);
	judge('R1', `the record (${COLLAPSED_KEY}) survived the restart`, recordHas(await collapsedRecord(), THIS_MAC, L.ex.product_vellis), { record: await collapsedRecord() });
	machineRules('R1', m ?? { name: THIS_MAC, remote: false, ssh: false, note: null, reason: null, empty: false, roots: [] });
	fact('R1', 'screenshot after the restart', { file: await shot('req94s2b-restart') });
}

// --- the remote machine (ssh) --------------------------------------------------------------------

async function gateSsh(ex: Expect): Promise<void> {
	const pvPath = tilde(ex.product_vellis, ex.home);
	const xPath = tilde(ex.claude_x, ex.home);
	const key = (rest: string) => `remote:${SSH_ALIAS}:${rest}`;
	const keys = { main: key(`pid:${ex.pids.main}`), wt: key('session:r-wt'), x: key('session:r-x'), nocwd: key('session:r-nocwd') };
	const ready = (w: WindowFacts): boolean => {
		const m = machineOf(w, SSH_ALIAS);
		return rootByPath(m, pvPath)?.title === PV_TITLE && rootByPath(m, xPath)?.title === 'x (1)' && (otherRoot(m)?.rows.some((r) => r.key === keys.nocwd) ?? false);
	};
	const { met, facts } = await waitForWindow(ready, 90_000);
	judge('S2', `the remote ${SSH_ALIAS} lists its roots within 90 s: product-vellis (2 · 1 waiting), x (1), Other`, met, { facts });
	const names = facts.machines.map((m) => m.name);
	const m = machineOf(facts, SSH_ALIAS);
	judge('S1', `the machines: This Mac, then ${SSH_ALIAS}`, names[0] === THIS_MAC && names[1] === SSH_ALIAS, { names });
	judge('S1', `${SSH_ALIAS} is a remote with the ssh badge and no Connecting / Can't note`, m?.remote === true && m.ssh && m.note === null && m.reason === null, { machine: m && { ...m, roots: m.roots.length } });
	judge('S1', 'the fake claude was asked over the sshd', calls('remote') > 0, { calls: calls('remote') });
	if (!m) return;
	const pv = rootByPath(m, pvPath);
	const x = rootByPath(m, xPath);
	const other = otherRoot(m);
	judge('S2', 'the repository and its worktree are ONE group on the remote: product-vellis (2 · 1 waiting)', pv?.title === PV_TITLE && JSON.stringify((pv?.rows ?? []).map((r) => r.key).sort()) === JSON.stringify([keys.main, keys.wt].sort()), { pv });
	judge('S2', 'the cwd ~/.claude/x is its own root x (1) (its .git file, which points into product-vellis, is not read), hover path ~/.claude/x', x?.title === 'x (1)' && x.path === '~/.claude/x' && x.rows.map((r) => r.key).join() === keys.x, { x });
	judge('S2', 'Other holds the remote row without a cwd', other?.rows.map((r) => r.key).join() === keys.nocwd && other.title === 'Other (1)', { other });
	const idx = (r: RootFacts | undefined) => (r ? m.roots.indexOf(r) : -1);
	judge('S2', 'the order on the remote: product-vellis (waiting) → x → Other (last)', idx(pv) === 0 && idx(x) === 1 && idx(other) === 2 && m.roots.length === 3, { titles: m.roots.map((r) => r.title) });
	machineRules('S2', m);
	const row = (k: string) => m.roots.flatMap((r) => r.rows).find((r) => r.key === k);
	judge('S2', 'the place column on the remote: the pid row Other, the rows without a pid Background (no tty)', row(keys.main)?.place === 'Other' && row(keys.wt)?.place === 'Background' && row(keys.x)?.place === 'Background', {
		places: { main: row(keys.main)?.place, wt: row(keys.wt)?.place, x: row(keys.x)?.place },
	});
	const mac = machineOf(facts, THIS_MAC);
	judge('S2', 'none of the remote’s rows is under This Mac', !(mac?.roots ?? []).some((r) => r.rows.some((x2) => /^r-(main|wt|x|nocwd)$/.test(x2.name ?? '') || x2.key.startsWith('remote:'))), {
		thisMac: mac?.roots.map((r) => ({ title: r.title, rows: r.rows.map((x2) => x2.name) })),
	});
	fact('S2', 'screenshot with the remote machine', { file: await shot('req94s2b-ssh') });

	const how = await pressHeading(SSH_ALIAS, pvPath);
	let w = (await waitForWindow((f) => rootByPath(machineOf(f, SSH_ALIAS), pvPath)?.expanded === 'false', 5_000)).facts;
	let rpv = rootByPath(machineOf(w, SSH_ALIAS), pvPath);
	const record = await collapsedRecord();
	judge('S3', 'the remote product-vellis heading folds (no rows, the heading with its counts) and the record holds it under the remote’s name', rpv?.expanded === 'false' && rpv.rows.length === 0 && rpv.title === PV_TITLE && recordHas(record, SSH_ALIAS, ex.product_vellis) && !recordHas(record, THIS_MAC, ex.product_vellis), { how, rpv, record });
	await pressHeading(SSH_ALIAS, pvPath);
	w = (await waitForWindow((f) => rootByPath(machineOf(f, SSH_ALIAS), pvPath)?.expanded === 'true', 5_000)).facts;
	rpv = rootByPath(machineOf(w, SSH_ALIAS), pvPath);
	judge('S3', 'pressed again it opens with both rows', rpv?.expanded === 'true' && rpv.rows.length === 2, { rpv });
}

// --- the run -------------------------------------------------------------------------------------

describe('要件94 ステージ2b gate: the Agents window in root groups (契約16)', function () {
	this.timeout(600_000);
	let ex: Expect | null = null;
	let opened = false;
	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		ex = readExpect();
		fact('setup', 'the app is up with the fixtures', { variant: VARIANT, home: FX_HOME, expect: ex, pid: appPid() });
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
		opened = await openAgentsWindow(VARIANT === 'ssh' ? 'S1' : VARIANT === 'restart' ? 'R1' : 'M1');
	});
	if (VARIANT === 'restart') {
		it('R1: the folded root is still folded after the restart; the others are open', async () => {
			if (!opened) throw new Error('the Agents window did not open');
			await gateRestart(local(ex!));
		});
	} else if (VARIANT === 'ssh') {
		it('S1〜S3: the remote machine in root groups', async () => {
			if (!opened) throw new Error('the Agents window did not open');
			await gateSsh(ex!);
		});
	} else {
		it('M1〜M3: This Mac → root groups, headings, order, place column', async () => {
			if (!opened) throw new Error('the Agents window did not open');
			await gateMainGroups(local(ex!));
		});
		it('M4: a heading folds / opens its rows; it ends folded and remembered', async () => {
			if (!opened) throw new Error('the Agents window did not open');
			await gateMainFold(local(ex!));
		});
	}
	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`req94s2b gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
