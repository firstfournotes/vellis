import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { invokeFromPage, report, shot, waitForAppMounted } from '../gate-helpers';

/**
 * 要件104 ステージ2 AC-104-14 の 14-9 (the remote machines' records in the Usage window, 追補a の A7) — checked on the live
 * windows of a webdriver build on a real screen, against a real sshd (the jsdom / Rust tests are
 * `src/lib/usage/*.req104*.test.ts`, `src/components/usage/*.req104*.test.ts` and `src-tauri/tests/acceptance_req104*.rs`).
 *
 * The contract (docs/requirements/req-104.md 追補a の A7; the decisions of the stage-2 brief 5・6・8・9): the hosts of
 * `agents.remoteHosts` are environments of the Usage window (All environments = This Mac + every host, This Mac, one host
 * as `ssh:<host>`). One fixed command reads each host's records over the shared connection and only numbers and session
 * ids come back; they are summed with This Mac's (a session of another machine is another session, even with the same
 * id). The window draws what Rust keeps at once (`cached`) and reads the hosts again when shown, when the period changes
 * (`fetch`: only what is older than 5 minutes) and on Refresh (`refresh`: always); the providers and the environments
 * only change what is drawn (no read). A host that could not be read gets one line `Could not read <host>: …` under the
 * total and This Mac's numbers are still shown.
 *
 * The machine: the disposable sshd on 127.0.0.1 (scripts/e2e-sshd.sh, alias `vellis-e2e`; its own keys, never the user's
 * ~/.ssh, no network). The app runs in that sshd's fake home with agents.remoteHosts = ["vellis-e2e"] (`req94s2b ssh`);
 * This Mac's records are req104-fixtures.sh's in that home. The sshd's sessions get a home of their own
 * (<base>/rhome, from the home's .zshenv; req104s2-fixtures.sh) holding the remote's made-up records, and the runs of the
 * usage command are counted there by their first line (`vl_since=…; vl_bucket=…; vl_count=…; vl_days=…`) in
 * <base>/runs.log. Every record's conversation fields hold SECRET-R104S2-… / SECRET-R104-… markers. No real input: webdriver
 * clicks in the pages and `invoke` from them; no AX.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req104s2-report.jsonl`; `pass` true / false; a line
 * without `pass` is a fact; an `environment` line is a stop of the environment, never green):
 *   - G0  the Agents window opens, and the Usage window from it (agents_open_usage)
 *   - E   (1) the environments: All environments, This Mac, vellis-e2e; (2) All environments, 7 days: the total and the
 *         sessions are This Mac + the remote (hand-computed in the fixtures), as tokens and as cost, the providers and the
 *         models of both; showing the window read the host once (7 days); every run's first line is the four numbers only
 *   - H   (3) vellis-e2e chosen: only the remote's numbers; no read
 *   - M   (4) This Mac chosen: only This Mac's numbers, the host skipped; no read
 *   - P   (5) 30 days and Past 24h read the host once each (their periods); back to 7 days within 5 minutes reads nothing;
 *         Refresh reads it once more; the providers and the environments read nothing; `cached` of a period never read
 *         says the host is pending and reads nothing; the sums of every period and environment
 *   - S   (7) no SECRET marker on any screen read, in any answer, or in the runs' log
 *   - F   (6) the sshd stopped, Refresh: one line `Could not read vellis-e2e: …` (ASCII) under the total, as tokens and as
 *         cost, and This Mac's numbers still shown
 *   - W   (7) the remote's home is as it was: no file added, removed or changed
 *   - the last `it` fails when any judgement failed or the environment stopped a gate, so the wdio exit status is the verdict
 *
 * Build and run (no screen lock):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate104s2
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool      (run-gate-spec.sh needs it; this spec does not use AX)
 *   export VELLIS_GATE_BIN=<out>/vellis-gate104s2 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req104s2
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise. A locked screen stops it before anything
 * is started (run-gate-spec.sh) or, when it locks later, before the gates (an `environment` row).
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'ssh';
const BASE = process.env.VELLIS_GATE_REQ104S2_BASE ?? '';
const SSHD_DIR = process.env.VELLIS_E2E_SSHD_DIR ?? '';
const REPORT = 'req104s2-report.jsonl';

const AGENTS_LABEL = 'agents';
const USAGE_LABEL = 'usage';
/** A host's read is cut off after 90 s (REMOTE_USAGE_RUN_TIMEOUT); the gates wait a little longer. */
const READ_WAIT = 120_000;
/** `fetch` reads a host again only when its numbers are older than this (REMOTE_USAGE_FRESH_SECS = 300). */
const FRESH_MS = 300_000;
const PERIOD_OF_COUNT: Readonly<Record<number, string>> = { 24: '24h', 7: '7d', 30: '30d', 90: '90d' };

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, item, pass, variant: VARIANT, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, variant: VARIANT, ...extra });
}
/** The environment, not the product, stopped `gate`: one `environment` row (no `pass`); never green. */
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): void {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...extra });
}

// --- the fixtures --------------------------------------------------------------------------------

interface Want {
	processed: number;
	sessions: number;
	cost: number;
	tokens_text: string;
	sessions_text: string;
	cost_text: string;
}
type Provider = 'claude' | 'codex';
interface Expect {
	alias: string;
	port: number;
	app_home: string;
	sshd_dir: string;
	rhome: string;
	runs: string;
	markers: string[];
	reports: Record<string, Want>;
	providers: Record<string, Record<Provider, { processed: number; sessions: number }>>;
	models: Record<string, string[]>;
}
let X: Expect;

function want(key: string): Want {
	const w = X.reports[key];
	if (!w) throw new Error(`no expectation ${key} in the fixtures`);
	return w;
}

/** One run of the usage command over the sshd, by its first line (req104s2-fixtures.sh's .zshenv). */
interface Run {
	at: number;
	line: string;
	count: number | null;
	period: string | null;
}
const RUN_LINE = /^(\d+) vl_since=(\d+); vl_bucket=(\d+); vl_count=(\d+); vl_days=(\d+)$/;
function runs(): Run[] {
	let text = '';
	try {
		text = fs.readFileSync(X.runs, 'utf8');
	} catch {
		return [];
	}
	return text
		.split('\n')
		.filter((l) => l.length > 0)
		.map((line) => {
			const m = RUN_LINE.exec(line);
			const count = m ? Number(m[4]) : null;
			return { at: m ? Number(m[1]) * 1000 : 0, line, count, period: count !== null ? (PERIOD_OF_COUNT[count] ?? null) : null };
		});
}

/** Every file and folder under `dir` (lstat: size, mtime, kind). */
function snapshot(dir: string): Record<string, string> {
	const out: Record<string, string> = {};
	const walk = (d: string) => {
		for (const name of fs.readdirSync(d).sort()) {
			const p = path.join(d, name);
			const st = fs.lstatSync(p);
			if (st.isDirectory()) {
				out[`${p}/`] = 'dir';
				walk(p);
			} else {
				out[p] = `${st.isSymbolicLink() ? 'link' : 'file'} ${st.size} ${st.mtimeMs}`;
			}
		}
	};
	walk(dir);
	return out;
}

function screenLocked(): boolean {
	try {
		const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
		return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
	} catch {
		return false;
	}
}

// --- the answers ---------------------------------------------------------------------------------

interface RemoteStatus {
	host: string;
	state: 'ok' | 'pending' | 'failed' | 'skipped';
	message: string | null;
	fetched_at_ms: number | null;
}
interface Report {
	environment: string;
	total: { sessions: number; processed: number; cost_usd: number };
	providers: Array<{ provider: Provider; sessions: number; processed: number }>;
	models: Array<{ model: string; processed: number }>;
	remotes?: RemoteStatus[];
}
/** Every answer read in this run (the markers must be in none). */
const answers: string[] = [];
/** Every page text read in this run (the markers must be in none). */
const texts: string[] = [];

/** What Rust keeps (`remote: 'cached'`: nothing is read on the host), asked from the Usage window. */
async function cached(period: string, environmentChoice: string, provider = 'all'): Promise<Report | null> {
	const r = await invokeFromPage<Report>('usage_report', { period, provider, environment: environmentChoice, remote: 'cached' });
	answers.push(JSON.stringify(r));
	return r.ok ? r.value : null;
}

function sameCost(a: number | undefined, b: number): boolean {
	return typeof a === 'number' && Math.abs(a - b) < 0.005;
}

/** Judge an answer's total against the fixtures' sums. */
function judgeAnswer(gate: string, what: string, r: Report | null, w: Want): void {
	judge(gate, `${what}: processed ${w.processed}, ${w.sessions} sessions, cost ${w.cost} (usage_report cached)`, !!r && r.total.processed === w.processed && r.total.sessions === w.sessions && sameCost(r.total.cost_usd, w.cost), {
		total: r?.total ?? null,
	});
}

function hostState(r: Report | null, host: string): RemoteStatus | null {
	return r?.remotes?.find((x) => x.host === host) ?? null;
}

// --- the pages -----------------------------------------------------------------------------------

async function waitInPage(pred: () => boolean, timeout = 20_000): Promise<boolean> {
	return browser
		.waitUntil(async () => browser.execute(pred), { timeout, interval: 300 })
		.then(() => true)
		.catch(() => false);
}

async function clickTestId(id: string): Promise<boolean> {
	return browser.execute((tid: string) => {
		const el = document.querySelector(`[data-testid="${tid}"]`) as HTMLElement | null;
		if (!el) return false;
		el.click();
		return true;
	}, id);
}

async function chooseOption(id: string, value: string): Promise<boolean> {
	return browser.execute(
		(tid: string, v: string) => {
			const el = document.querySelector(`[data-testid="${tid}"]`) as HTMLSelectElement | null;
			if (!el || !Array.from(el.options).some((o) => o.value === v)) return false;
			el.value = v;
			el.dispatchEvent(new Event('change', { bubbles: true }));
			el.dispatchEvent(new Event('input', { bubbles: true }));
			return el.value === v;
		},
		id,
		value,
	);
}

interface Note {
	host: string;
	state: string;
	text: string;
}
interface View {
	total: string;
	sessions: string;
	notes: Note[];
	options: Array<{ value: string; label: string; selected: boolean }>;
	providers: string[];
	breakdown: string[];
	text: string;
}
async function readView(): Promise<View> {
	const v = (await browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const t = (id: string) => collapse(document.querySelector(`[data-testid="${id}"]`)?.textContent);
		const select = document.querySelector('[data-testid="usage-environment"]') as HTMLSelectElement | null;
		return {
			total: t('usage-total'),
			sessions: t('usage-total-sessions'),
			notes: Array.from(document.querySelectorAll('[data-testid="usage-remote-note"]')).map((n) => ({
				host: n.getAttribute('data-host') ?? '',
				state: n.getAttribute('data-state') ?? '',
				text: collapse(n.textContent),
			})),
			options: select ? Array.from(select.options).map((o) => ({ value: o.value, label: collapse(o.textContent), selected: o.selected })) : [],
			providers: Array.from(document.querySelectorAll('[data-testid="usage-provider-row"]')).map((r) => r.getAttribute('data-provider') ?? ''),
			breakdown: Array.from(document.querySelectorAll('[data-testid="usage-breakdown-row"] [data-testid="usage-breakdown-name"]')).map((n) => collapse(n.textContent)),
			text: document.body.innerText,
		};
	})) as View;
	texts.push(v.text);
	return v;
}

/** Wait until the total reads `total` and the sessions `sessions` (and, when `noNote`, no remote line is shown). */
async function waitView(total: string, sessions: string, timeout = 20_000, noNote = true): Promise<{ ok: boolean; view: View; seen: Note[] }> {
	const deadline = Date.now() + timeout;
	const seen: Note[] = [];
	let view = await readView();
	for (;;) {
		for (const n of view.notes) if (!seen.some((s) => s.text === n.text && s.state === n.state)) seen.push(n);
		if (view.total === total && view.sessions === sessions && (!noNote || view.notes.length === 0)) return { ok: true, view, seen };
		if (Date.now() >= deadline) return { ok: false, view, seen };
		await browser.pause(150);
		view = await readView();
	}
}

/** Wait until the runs' log has `n` lines more than `from` (or the time is up). */
async function waitRuns(from: number, n: number, timeout = READ_WAIT): Promise<Run[]> {
	const deadline = Date.now() + timeout;
	while (runs().length < from + n && Date.now() < deadline) await browser.pause(300);
	return runs().slice(from);
}

const sorted = (xs: string[]) => [...xs].sort();
const sameList = (a: string[], b: string[]) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

// --- the run -------------------------------------------------------------------------------------

describe('要件104 ステージ2 gate (AC-104-14 の 14-9): the Usage window reads a remote machine over the disposable sshd', function () {
	this.timeout(900_000);
	let usable = false;
	let usageOpen = false;
	let remoteBefore: Record<string, string> = {};
	/** When the host was first read for 7 days (the log's clock, ms). */
	let first7dAt = 0;

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_REQ104S2_BASE: BASE, VELLIS_E2E_SSHD_DIR: SSHD_DIR })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req104s2)`);
		}
		X = JSON.parse(fs.readFileSync(path.join(BASE, 'expect.json'), 'utf8')) as Expect;
		const refuse = (reason: string, extra: Record<string, unknown> = {}) => {
			environment('setup', reason, extra);
			throw new Error(`environment (setup): ${reason}`);
		};
		if (fs.realpathSync(SSHD_DIR) !== X.sshd_dir) refuse(`the fixtures' sshd ${X.sshd_dir} is not this run's ${SSHD_DIR}`);
		if (!fs.existsSync(path.join(X.sshd_dir, '.vellis-e2e-sshd'))) refuse(`${X.sshd_dir} is not a disposable sshd`);
		const sshdConfig = fs.readFileSync(path.join(X.sshd_dir, 'sshd', 'sshd_config'), 'utf8');
		if (!sshdConfig.split('\n').includes('ListenAddress 127.0.0.1')) refuse('the sshd does not listen on 127.0.0.1 only; refusing');
		const settingsFile = path.join(X.app_home, '.config', 'vellis', 'settings.json');
		const settings = fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf8') : '';
		let hosts: unknown = null;
		try {
			hosts = (JSON.parse(settings) as Record<string, unknown>)['agents.remoteHosts'];
		} catch {
			hosts = null;
		}
		if (JSON.stringify(hosts) !== JSON.stringify([X.alias])) refuse(`settings.json does not register exactly ${X.alias}`, { settings });
		if (!X.rhome.startsWith(`${BASE}/`) || !X.runs.startsWith(`${BASE}/`)) refuse('the remote home or the runs log is not under the base; refusing');
		await waitForAppMounted();
		// A locked screen: wait for it (2 minutes), then stop (never green).
		let locked = screenLocked();
		const lockDeadline = Date.now() + 120_000;
		while (locked && Date.now() < lockDeadline) {
			await browser.pause(5_000);
			locked = screenLocked();
		}
		if (locked) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked) for 2 minutes; nothing was run');
		usable = !locked;
		remoteBefore = snapshot(X.rhome);
		fact('setup', 'the app is up with the req94s2b (ssh) + req104 + req104s2 fixtures', {
			expect: X,
			settings,
			runs: runs().map((r) => r.line),
			remote_files: Object.keys(remoteBefore).length,
		});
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
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails, environments, runs: X ? runs().map((r) => r.line) : null });
	});

	it('G0: the Agents window opens, and the Usage window from it', async function () {
		if (!usable) return this.skip();
		const shown = await invokeFromPage<null>('agents_show_window');
		fact('G0', 'agents_show_window from the document window', { ok: shown.ok, error: shown.error });
		const agents = await browser
			.waitUntil(async () => (await browser.getWindowHandles()).includes(AGENTS_LABEL), { timeout: 15_000, interval: 300 })
			.then(() => true)
			.catch(() => false);
		if (!judge('G0', 'the window labelled "agents" exists', agents, { handles: await browser.getWindowHandles() })) return;
		await browser.switchToWindow(AGENTS_LABEL);
		judge('G0', 'the Agents window shows its view', await waitInPage(() => document.querySelector('[data-testid="agents-window-view"]') !== null));
		const opened = await invokeFromPage<null>('agents_open_usage');
		judge('G0', 'agents_open_usage from the Agents window', opened.ok, { error: opened.error });
		usageOpen = await browser
			.waitUntil(async () => (await browser.getWindowHandles()).filter((h) => h === USAGE_LABEL).length === 1, { timeout: 20_000, interval: 300 })
			.then(() => true)
			.catch(() => false);
		if (!judge('G0', 'one window labelled "usage"', usageOpen, { handles: await browser.getWindowHandles() })) return;
		await browser.switchToWindow(USAGE_LABEL);
		usageOpen = judge('G0', 'the Usage window shows its view', await waitInPage(() => document.querySelector('[data-testid="usage-window-view"]') !== null));
	});

	it('E: the host is an environment; All environments = This Mac + the remote; showing the window read the host once', async function () {
		if (!usable) return this.skip();
		if (!usageOpen) throw new Error('the Usage window did not open');
		const alias = X.alias;
		const hasHost = await waitInPage(() => Array.from(document.querySelectorAll('[data-testid="usage-environment"] option')).some((o) => (o as HTMLOptionElement).value.startsWith('ssh:')), 20_000);
		let v = await readView();
		judge('E', `(1) the environments are All environments, This Mac, ${alias} (ssh:${alias})`, hasHost && JSON.stringify(v.options.map((o) => [o.value, o.label])) === JSON.stringify([['all', 'All environments'], ['local', 'This Mac'], [`ssh:${alias}`, alias]]), {
			options: v.options,
		});
		judge('E', 'All environments is chosen', v.options.find((o) => o.selected)?.value === 'all', { options: v.options });
		judge('E', 'Tokens is pressed', await clickTestId('usage-mode-tokens'));
		const all7 = want('all-7d');
		const came = await waitView(all7.tokens_text, all7.sessions_text, READ_WAIT);
		v = came.view;
		fact('E', 'the lines seen while the host was read (`Reading …` while pending)', { seen: came.seen });
		judge('E', `(2) All environments, 7 days: ${all7.tokens_text}, ${all7.sessions_text} (This Mac ${want('local-7d').tokens_text} + ${alias} ${want('remote-7d').tokens_text}; r104-a of both machines counted twice)`, came.ok, {
			total: v.total,
			sessions: v.sessions,
			notes: v.notes,
		});
		judge('E', 'no line under the total once the host is read', v.notes.length === 0, { notes: v.notes });
		judge('E', 'Claude Code and Codex apart', JSON.stringify(v.providers) === JSON.stringify(['claude', 'codex']), { providers: v.providers });

		await browser.pause(1_500);
		const r = runs();
		first7dAt = r[0]?.at ?? 0;
		judge('E', 'showing the window read the host once, for 7 days', r.length === 1 && r[0]!.period === '7d', { runs: r.map((x) => x.line) });
		judge('E', "every run's first line is the four numbers only (vl_since / vl_bucket / vl_count / vl_days)", r.every((x) => x.count !== null), { runs: r.map((x) => x.line) });

		const a = await cached('7d', 'all');
		judgeAnswer('E', 'All environments, 7 days', a, all7);
		judge('E', `the answer: ${alias} ok, with the time it was read`, hostState(a, alias)?.state === 'ok' && typeof hostState(a, alias)?.fetched_at_ms === 'number' && (a?.remotes?.length ?? 0) === 1, { remotes: a?.remotes ?? null });
		judge('E', "the answer's environment is the string all", a?.environment === 'all', { environment: a?.environment ?? null });
		for (const p of ['claude', 'codex'] as const) {
			const got = a?.providers.find((x) => x.provider === p);
			const w = X.providers['all-7d']![p];
			judge('E', `${p}: ${w.processed} tokens, ${w.sessions} sessions (both machines)`, !!got && got.processed === w.processed && got.sessions === w.sessions, { got });
		}
		judge('E', `the models of both machines: ${X.models['all-7d']!.join(', ')}`, !!a && sameList(a.models.map((m) => m.model), X.models['all-7d']!), { models: a?.models ?? null });
		judge('E', 'Breakdown by model is pressed', await clickTestId('usage-breakdown-model'));
		v = await readView();
		judge('E', 'Breakdown by model on screen: the models of both machines', sameList(v.breakdown, X.models['all-7d']!), { breakdown: v.breakdown });
		fact('E', 'screenshot, All environments, Tokens, 7 days', { file: await shot('req104s2-all-tokens') });

		judge('E', 'Cost is pressed', await clickTestId('usage-mode-cost'));
		const cost = await waitView(all7.cost_text, all7.sessions_text, 10_000);
		judge('E', `(2) All environments, 7 days, Cost: ${all7.cost_text}`, cost.ok, { total: cost.view.total, sessions: cost.view.sessions });
		fact('E', 'screenshot, All environments, Cost, 7 days', { file: await shot('req104s2-all-cost') });
		judge('E', 'Tokens is pressed again', await clickTestId('usage-mode-tokens'));
		judge('E', 'no read for Cost / Tokens', runs().length === 1, { runs: runs().map((x) => x.line) });
	});

	it('H: the host chosen — only its numbers; nothing is read', async function () {
		if (!usable) return this.skip();
		if (!usageOpen) throw new Error('the Usage window did not open');
		const alias = X.alias;
		const runs0 = runs().length;
		judge('H', `${alias} is chosen`, await chooseOption('usage-environment', `ssh:${alias}`));
		const w = want('remote-7d');
		const got = await waitView(w.tokens_text, w.sessions_text, 20_000);
		judge('H', `(3) ${alias}, 7 days: ${w.tokens_text}, ${w.sessions_text}`, got.ok, { total: got.view.total, sessions: got.view.sessions, notes: got.view.notes });
		judge('H', `${alias} stays chosen`, got.view.options.find((o) => o.selected)?.value === `ssh:${alias}`, { options: got.view.options });
		const a = await cached('7d', `ssh:${alias}`);
		judgeAnswer('H', `${alias}, 7 days`, a, w);
		judge('H', `the answer: ${alias} ok; the environment ssh:${alias}`, hostState(a, alias)?.state === 'ok' && a?.environment === `ssh:${alias}`, { remotes: a?.remotes ?? null, environment: a?.environment ?? null });
		for (const p of ['claude', 'codex'] as const) {
			const g = a?.providers.find((x) => x.provider === p);
			const pw = X.providers['remote-7d']![p];
			judge('H', `${p} of ${alias} only: ${pw.processed} tokens, ${pw.sessions} session(s)`, !!g && g.processed === pw.processed && g.sessions === pw.sessions, { got: g });
		}
		judge('H', `the models of ${alias} only: ${X.models['remote-7d']!.join(', ')}`, !!a && sameList(a.models.map((m) => m.model), X.models['remote-7d']!), { models: a?.models ?? null });
		judge('H', 'Cost is pressed', await clickTestId('usage-mode-cost'));
		const cost = await waitView(w.cost_text, w.sessions_text, 10_000);
		judge('H', `(3) ${alias}, Cost: ${w.cost_text}`, cost.ok, { total: cost.view.total });
		fact('H', `screenshot, ${alias}, Cost, 7 days`, { file: await shot('req104s2-host-cost') });
		judge('H', 'Tokens is pressed again', await clickTestId('usage-mode-tokens'));
		await browser.pause(1_000);
		judge('H', 'choosing the host read nothing (cached only)', runs().length === runs0, { runs: runs().map((x) => x.line) });
	});

	it('M: This Mac chosen — none of the remote numbers; the host is skipped; nothing is read', async function () {
		if (!usable) return this.skip();
		if (!usageOpen) throw new Error('the Usage window did not open');
		const runs0 = runs().length;
		judge('M', 'This Mac is chosen', await chooseOption('usage-environment', 'local'));
		const w = want('local-7d');
		const got = await waitView(w.tokens_text, w.sessions_text, 20_000);
		judge('M', `(4) This Mac, 7 days: ${w.tokens_text}, ${w.sessions_text}`, got.ok, { total: got.view.total, sessions: got.view.sessions, notes: got.view.notes });
		const a = await cached('7d', 'local');
		judgeAnswer('M', 'This Mac, 7 days', a, w);
		judge('M', 'the answer: every host skipped', (a?.remotes ?? []).length > 0 && (a?.remotes ?? []).every((x) => x.state === 'skipped'), { remotes: a?.remotes ?? null });
		judge('M', `the models of This Mac only: ${X.models['local-7d']!.join(', ')}`, !!a && sameList(a.models.map((m) => m.model), X.models['local-7d']!), { models: a?.models ?? null });
		await browser.pause(1_000);
		judge('M', 'choosing This Mac read nothing', runs().length === runs0, { runs: runs().map((x) => x.line) });
	});

	it('P: the period read again (30 days, Past 24h); back to 7 days reads nothing; Refresh reads again; providers read nothing', async function () {
		if (!usable) return this.skip();
		if (!usageOpen) throw new Error('the Usage window did not open');
		const alias = X.alias;
		judge('P', 'All environments is chosen again', await chooseOption('usage-environment', 'all'));
		const all7 = want('all-7d');
		judge('P', 'All environments, 7 days again (what was kept)', (await waitView(all7.tokens_text, all7.sessions_text, 20_000)).ok);

		// 30 days: the host is read once, for 30 days.
		let runs0 = runs().length;
		judge('P', '30 days is pressed', await clickTestId('usage-period-30d'));
		const all30 = want('all-30d');
		const v30 = await waitView(all30.tokens_text, all30.sessions_text, READ_WAIT);
		fact('P', '30 days: the lines seen while the host was read', { seen: v30.seen });
		judge('P', `(5) All environments, 30 days: ${all30.tokens_text}, ${all30.sessions_text}`, v30.ok, { total: v30.view.total, sessions: v30.view.sessions, notes: v30.view.notes });
		await browser.pause(1_500);
		let r = runs().slice(runs0);
		judge('P', '(5) changing the period to 30 days read the host once, for 30 days', r.length === 1 && r[0]!.period === '30d', { runs: r.map((x) => x.line) });

		// Past 24h: once more, for 24 hours.
		runs0 = runs().length;
		judge('P', 'Past 24h is pressed', await clickTestId('usage-period-24h'));
		const all24 = want('all-24h');
		const v24 = await waitView(all24.tokens_text, all24.sessions_text, READ_WAIT);
		judge('P', `(5) All environments, Past 24h: ${all24.tokens_text}, ${all24.sessions_text}`, v24.ok, { total: v24.view.total, sessions: v24.view.sessions, notes: v24.view.notes });
		await browser.pause(1_500);
		r = runs().slice(runs0);
		judge('P', '(5) changing the period to Past 24h read the host once, for 24 hours', r.length === 1 && r[0]!.period === '24h', { runs: r.map((x) => x.line) });

		// The sums of every period and environment (what Rust keeps; nothing is read).
		runs0 = runs().length;
		for (const period of ['24h', '30d'] as const) {
			judgeAnswer('P', `All environments, ${period}`, await cached(period, 'all'), want(`all-${period}`));
			judgeAnswer('P', `${alias}, ${period}`, await cached(period, `ssh:${alias}`), want(`remote-${period}`));
			judgeAnswer('P', `This Mac, ${period}`, await cached(period, 'local'), want(`local-${period}`));
		}
		// `cached` of a period never read: the host is pending, and nothing is read.
		const a90 = await cached('90d', 'all');
		judge('P', `cached, 90 days (never read): ${alias} is pending`, hostState(a90, alias)?.state === 'pending', { remotes: a90?.remotes ?? null });
		await browser.pause(1_000);
		judge('P', 'the cached answers read nothing', runs().length === runs0, { runs: runs().map((x) => x.line) });

		// Back to 7 days within 5 minutes of its read: nothing is read (fetch keeps what is fresh).
		runs0 = runs().length;
		judge('P', '7 days is pressed again', await clickTestId('usage-period-7d'));
		judge('P', 'All environments, 7 days again', (await waitView(all7.tokens_text, all7.sessions_text, 20_000)).ok);
		await browser.pause(3_000);
		const age = Date.now() - first7dAt;
		if (first7dAt > 0 && age < FRESH_MS - 30_000) {
			judge('P', '(5) back to 7 days within 5 minutes of its read: nothing is read', runs().length === runs0, { runs: runs().slice(runs0).map((x) => x.line), age_ms: age });
		} else {
			fact('P', 'back to 7 days: more than 4.5 minutes after its read (or no read time); not judged', { age_ms: age, runs: runs().slice(runs0).map((x) => x.line) });
		}

		// Refresh: read once more (7 days).
		runs0 = runs().length;
		judge('P', 'Refresh is pressed', await clickTestId('usage-window-refresh'));
		r = await waitRuns(runs0, 1);
		await browser.pause(1_500);
		r = runs().slice(runs0);
		judge('P', '(5) Refresh read the host once more, for 7 days', r.length === 1 && r[0]!.period === '7d', { runs: r.map((x) => x.line) });
		const afterRefresh = await waitView(all7.tokens_text, all7.sessions_text, READ_WAIT);
		judge('P', `after Refresh: ${all7.tokens_text}, ${all7.sessions_text}`, afterRefresh.ok, { total: afterRefresh.view.total, sessions: afterRefresh.view.sessions, notes: afterRefresh.view.notes });

		// The providers and the environments: nothing is read.
		runs0 = runs().length;
		judge('P', 'Claude Code only is chosen', await chooseOption('usage-provider', 'claude'));
		const wc = want('all-7d-claude');
		const vc = await waitView(wc.tokens_text, wc.sessions_text, 20_000);
		judge('P', `All environments, Claude Code only: ${wc.tokens_text}, ${wc.sessions_text} (both machines)`, vc.ok, { total: vc.view.total, sessions: vc.view.sessions });
		judge('P', 'Codex only is chosen', await chooseOption('usage-provider', 'codex'));
		const wx = want('all-7d-codex');
		const vx = await waitView(wx.tokens_text, wx.sessions_text, 20_000);
		judge('P', `All environments, Codex only: ${wx.tokens_text}, ${wx.sessions_text} (both machines)`, vx.ok, { total: vx.view.total, sessions: vx.view.sessions });
		judge('P', 'All providers again', await chooseOption('usage-provider', 'all'));
		judge('P', `${alias} chosen again`, await chooseOption('usage-environment', `ssh:${alias}`));
		await waitView(want('remote-7d').tokens_text, want('remote-7d').sessions_text, 20_000);
		judge('P', 'All environments again', await chooseOption('usage-environment', 'all'));
		await waitView(all7.tokens_text, all7.sessions_text, 20_000);
		await browser.pause(1_500);
		judge('P', '(5) the providers and the environments read nothing', runs().length === runs0, { runs: runs().slice(runs0).map((x) => x.line) });
		judge('P', "every run's first line is the four numbers only", runs().every((x) => x.count !== null), { runs: runs().map((x) => x.line) });
	});

	it('S: no SECRET marker on any screen read, in any answer, or in the runs log', async function () {
		if (!usable) return this.skip();
		if (usageOpen) await readView();
		const log = runs().map((x) => x.line).join('\n');
		const onScreen = X.markers.filter((m) => texts.some((t) => t.includes(m)));
		const inAnswers = X.markers.filter((m) => answers.some((t) => t.includes(m)));
		const inLog = X.markers.filter((m) => log.includes(m));
		judge('S', `(7) no SECRET marker on the ${texts.length} screens read`, texts.length > 0 && onScreen.length === 0, { found: onScreen });
		judge('S', `(7) no SECRET marker in the ${answers.length} answers of usage_report`, answers.length > 0 && inAnswers.length === 0, { found: inAnswers });
		judge('S', '(7) no SECRET marker in the runs log (the first lines of the command)', inLog.length === 0, { found: inLog });
	});

	it('F: the sshd stopped — one line "Could not read vellis-e2e: …", This Mac\'s numbers still shown', async function () {
		if (!usable) return this.skip();
		if (!usageOpen) throw new Error('the Usage window did not open');
		const alias = X.alias;
		judge('F', 'All environments, 7 days, Tokens', (await chooseOption('usage-environment', 'all')) && (await clickTestId('usage-period-7d')) && (await clickTestId('usage-mode-tokens')));
		if (!fs.existsSync(path.join(X.sshd_dir, '.vellis-e2e-sshd'))) {
			environment('F', `${X.sshd_dir} is not the disposable sshd; not stopped`);
			return;
		}
		let stopped = '';
		try {
			stopped = execFileSync(path.resolve('scripts/e2e-sshd.sh'), ['stop', X.sshd_dir], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
		} catch (e) {
			environment('F', 'scripts/e2e-sshd.sh stop failed', { error: String(e) });
			return;
		}
		fact('F', 'scripts/e2e-sshd.sh stop', { out: stopped });
		const runs0 = runs().length;
		judge('F', 'Refresh is pressed', await clickTestId('usage-window-refresh'));
		const local7 = want('local-7d');
		const deadline = Date.now() + READ_WAIT + 30_000;
		let v = await readView();
		while (!v.notes.some((n) => n.state === 'failed') && Date.now() < deadline) {
			await browser.pause(500);
			v = await readView();
		}
		const failed = v.notes.filter((n) => n.state === 'failed');
		const line = failed[0]?.text ?? '';
		judge('F', `(6) one line for ${alias}, failed`, v.notes.length === 1 && failed.length === 1 && failed[0]!.host === alias, { notes: v.notes });
		judge('F', `(6) the line is "Could not read ${alias}: <why>" in ASCII`, line.startsWith(`Could not read ${alias}: `) && line.length > `Could not read ${alias}: `.length && /^[\x20-\x7e]+$/.test(line), { line });
		const still = await waitView(local7.tokens_text, local7.sessions_text, 10_000, false);
		judge('F', `(6) This Mac's numbers are still shown: ${local7.tokens_text}, ${local7.sessions_text}`, still.ok, { total: still.view.total, sessions: still.view.sessions });
		const a = await cached('7d', 'all');
		judge('F', `the answer: ${alias} failed with that line`, hostState(a, alias)?.state === 'failed' && hostState(a, alias)?.message === line, { remotes: a?.remotes ?? null });
		judgeAnswer('F', "All environments with the host failed = This Mac's", a, local7);
		judge('F', 'the failed read was not on the host (no run counted)', runs().length === runs0, { runs: runs().slice(runs0).map((x) => x.line) });
		fact('F', 'screenshot, the failure, Tokens', { file: await shot('req104s2-failed-tokens') });

		judge('F', 'Cost is pressed', await clickTestId('usage-mode-cost'));
		const cost = await waitView(local7.cost_text, local7.sessions_text, 10_000, false);
		const vc = cost.view;
		judge('F', `(6) Cost: This Mac's ${local7.cost_text} and the same one line`, cost.ok && vc.notes.length === 1 && vc.notes[0]!.text === line, { total: vc.total, notes: vc.notes });
		fact('F', 'screenshot, the failure, Cost', { file: await shot('req104s2-failed-cost') });
		judge('F', 'Tokens is pressed again', await clickTestId('usage-mode-tokens'));

		judge('F', `${alias} is chosen`, await chooseOption('usage-environment', `ssh:${alias}`));
		await browser.pause(800);
		const vh = await readView();
		judge('F', `${alias} chosen: the same one line`, vh.notes.length === 1 && vh.notes[0]!.text === line, { notes: vh.notes, total: vh.total, sessions: vh.sessions });
		judge('F', 'This Mac is chosen', await chooseOption('usage-environment', 'local'));
		const vl = await waitView(local7.tokens_text, local7.sessions_text, 10_000);
		judge('F', 'This Mac chosen: its numbers, no line (the host is not read)', vl.ok, { total: vl.view.total, sessions: vl.view.sessions, notes: vl.view.notes });
		await chooseOption('usage-environment', 'all');
		judge('F', '(7) no SECRET marker in the line', X.markers.every((m) => !line.includes(m)), { line });
	});

	it('W: the remote home is as it was (the command wrote nothing there)', function () {
		if (!usable) return this.skip();
		const now = snapshot(X.rhome);
		const added = Object.keys(now).filter((k) => !(k in remoteBefore));
		const removed = Object.keys(remoteBefore).filter((k) => !(k in now));
		const changed = Object.keys(now).filter((k) => k in remoteBefore && remoteBefore[k] !== now[k]);
		judge('W', `(7) no file added, removed or changed under ${X.rhome}`, Object.keys(remoteBefore).length > 0 && added.length === 0 && removed.length === 0 && changed.length === 0, {
			files: Object.keys(now).length,
			added,
			removed,
			changed: changed.map((k) => [k, remoteBefore[k], now[k]]),
		});
	});

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 && environments.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed, ${environments.length} environment stop(s)`, {
			fails,
			environments,
			runs: X ? runs().map((r) => r.line) : null,
		});
		if (fails.length > 0 || environments.length > 0) {
			throw new Error(`req104s2 gate: ${fails.length} judgement(s) failed, ${environments.length} environment stop(s):\n${[...fails, ...environments].join('\n')}`);
		}
	});
});
