import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { invokeFromPage, report, shot, waitForAppMounted } from '../gate-helpers';

/**
 * 要件104 ステージ1 (Agents の窓の使用量の棒・Usage の窓) — checked on the live windows of a webdriver build on a real
 * screen (the jsdom tests are `src/components/agents/AgentsWindowView.req104.wiring.test.ts`,
 * `src/components/agents/AgentsWindowPage.req104.wiring.test.ts`, `src/components/usage/UsageWindowPage.req104.wiring.test.ts`;
 * the pure functions `src/lib/agents/usage-bars.req104.acceptance.test.ts`; Rust `src-tauri/tests/acceptance_req104*.rs`).
 *
 * The contract (docs/requirements/req-104.md, 追補a first): the Agents window's band shows one bar per limit of Claude
 * Code's `/cost` (all models, then each model), each with its name, `NN% used` / `NN% of <model> limit`, the now mark
 * and `Now: day N of 7`, and `Resets …`; the used part is blue / yellow / red by the pace (tokens --color-accent /
 * --color-usage-warning (Issue #1052; was --color-warning) / --color-danger), the rest grey; a pace sentence when the week runs out before the reset; no
 * five-hour limit and no Estimated total. Pressing the bars opens the Usage window (one for the app; pressed again it
 * is brought forward, still one). The Usage window reads the records' numbers: the period, Cost / Tokens / Limits, the
 * providers and environments change the totals, the graph, Totals, Tokens by type and the Breakdown; Limits shows the
 * bars and the whole `/cost` text (as text). The relay note sits under the list.
 *
 * The app, its throwaway home and the fake `claude` are those of `run-gate-spec.sh req94s2b main`
 * (req94s2b-fixtures.sh); req104-fixtures.sh then gives the fake `claude` an answer for
 * `-p /cost --no-session-persistence --output-format json` (67% / 18% / 96%, resetting at 12am four days from today in
 * this Mac's zone) and writes made-up Claude Code and Codex records under the throwaway home's ~/.claude/projects and
 * ~/.codex/sessions (their conversation fields hold SECRET-R104-… markers). Nothing of the user's is touched: no real
 * Claude Code or Codex, no network, no ~/.claude of the user. No real input: webdriver clicks in the pages, the window
 * resized through webdriver; AX (axtool) only reads the windows and raises one of the app's own.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req104-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact):
 *   - G0  the Agents window opens
 *   - B   the bars: three, in /cost's order, their words; `/cost` ran once for the window being shown (the fake's log);
 *         the used part's width is its % of the track; the now mark at the week's elapsed part and `Now: day N of 7`;
 *         the used part's colour is the token of its pace (yellow / blue / red) and the track a grey token, as shown /
 *         light / dark; the name bold; the pace sentence (`… before <weekday>'s reset.`); no `5-hour`, no `Estimated` in
 *         the band; the relay note under the list (not connected); `Updated … ago` and `Refresh`
 *   - N   narrow window: every `NN% used` still whole inside the band
 *   - R   Refresh: `/cost` runs once more (the fake's log)
 *   - O   pressing the bars: the Usage window (label `usage`) appears — one; pressed again (another window of the app in
 *         front) still one, and it is the main window again (AX, when axtool is given)
 *   - U   the Usage window: Tokens / Cost for 7 days, 30 days, Past 24h, Claude Code only, Codex only — the totals, the
 *         sessions, the points of the graph (an SVG), Totals, Tokens by type, the Breakdown by model (`—` for the model
 *         without a price) and by day; every cost says Estimated; none of the SECRET markers is on screen
 *   - L   Limits: the three bars (same words and colours) and the whole `/cost` text in a <pre>, `<b>` as text;
 *         Refresh there runs `/cost` once more
 *   - screenshots of the Agents window (light / dark), the Usage window (Tokens, Cost, Limits)
 *   - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Build and run (no screen lock):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate104
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate104 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req104
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const FX_HOME = process.env.VELLIS_GATE_REQ94S2B_HOME ?? '';
const REPORT = 'req104-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';

const AGENTS_LABEL = 'agents';
const USAGE_LABEL = 'usage';
const USAGE_TITLE = 'Usage';
const DAY_MS = 24 * 3_600_000;
const COST_ARGS = '-p /cost --no-session-persistence --output-format json';
const GREY_TOKENS = ['--color-bg-active', '--color-border', '--color-border-strong', '--color-bg-raised', '--color-bg-hover', '--color-text-muted'];
// Issue #1052 で改めた(2026-12-15・仕様の変更に合わせる): 黄は棒だけの明るい黄のトークン。元は warning: '--color-warning'。
const BAR_TOKEN: Readonly<Record<string, string>> = { accent: '--color-accent', warning: '--color-usage-warning', danger: '--color-danger' };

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

interface ExpectBar {
	name: string;
	used: number;
	used_text: string;
	color: 'accent' | 'warning' | 'danger';
}
interface ExpectReport {
	tokens: string;
	sessions: string;
	cost?: string;
	points?: number;
}
interface Expect {
	zone: string;
	reset_ms: number;
	resets: string;
	reset_weekday: string;
	full_text: string;
	bars: ExpectBar[];
	markers: string[];
	reports: Record<string, ExpectReport>;
	models_7d: string[];
	unpriced_model: string;
}

function readExpect(): Expect {
	return JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req94s2b', 'req104-expect.json'), 'utf8')) as Expect;
}
/** How many times the fake `claude` ran `/cost` so far. */
function costRuns(): number {
	try {
		return fs
			.readFileSync(path.join(FX_HOME, '.req94s2b', 'calls.log'), 'utf8')
			.split('\n')
			.filter((line) => line.endsWith(COST_ARGS)).length;
	} catch {
		return 0;
	}
}
/** The week's elapsed part and day number now (the formula of 決めたこと 4). */
function weekNow(resetMs: number, now = Date.now()): { fraction: number; day: number } {
	const elapsed = now - (resetMs - 7 * DAY_MS);
	const fraction = Math.min(1, Math.max(0, elapsed / (7 * DAY_MS)));
	const day = Math.min(7, Math.max(1, Math.floor(elapsed / DAY_MS) + 1));
	return { fraction, day };
}

// --- AX ------------------------------------------------------------------------------------------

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
interface AxWindow {
	index: number;
	title: string;
	main: boolean;
	focused: boolean;
}
function axWindows(pid: number): AxWindow[] | null {
	try {
		const out = execFileSync(axtool, ['axwins', String(pid)], { encoding: 'utf8', env: axEnv(), timeout: 30_000 });
		return out
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as AxWindow);
	} catch {
		return null;
	}
}
function axRaise(pid: number, index: number): string {
	try {
		return execFileSync(axtool, ['raise', String(pid), String(index)], { encoding: 'utf8', env: axEnv(), timeout: 30_000 }).trim();
	} catch (e) {
		return String((e as { message?: string }).message ?? e);
	}
}

// --- windows -------------------------------------------------------------------------------------

async function handlesOf(label: string): Promise<number> {
	return (await browser.getWindowHandles()).filter((h) => h === label).length;
}

async function openAgentsWindow(gate: string): Promise<boolean> {
	const docHandle = await browser.getWindowHandle();
	const shown = await invokeFromPage<null>('agents_show_window');
	fact(gate, 'agents_show_window from the document window', { ok: shown.ok, error: shown.error, docHandle });
	const found = await browser
		.waitUntil(async () => (await browser.getWindowHandles()).includes(AGENTS_LABEL), { timeout: 15_000, interval: 300 })
		.then(() => true)
		.catch(() => false);
	if (!judge(gate, 'the window labelled "agents" exists', found, { handles: await browser.getWindowHandles() })) return false;
	await browser.switchToWindow(AGENTS_LABEL);
	const view = await browser
		.waitUntil(async () => browser.execute(() => document.querySelector('[data-testid="agents-window-view"]') !== null), { timeout: 20_000, interval: 300 })
		.then(() => true)
		.catch(() => false);
	return judge(gate, 'the Agents window shows its view', view);
}

// --- reading a page --------------------------------------------------------------------------------

interface BarFacts {
	name: string;
	nameWeight: number;
	used: string;
	resets: string;
	nowText: string | null;
	track: { left: number; width: number; color: string } | null;
	fill: { width: number; color: string } | null;
	mark: { center: number } | null;
	usedBox: { left: number; right: number; clipped: boolean } | null;
}
interface BandFacts {
	theme: string | null;
	tokens: Record<string, string>;
	undefinedTokens: string[];
	bars: BarFacts[];
	pace: string | null;
	bandText: string;
	bandBox: { left: number; right: number } | null;
	updated: string | null;
	refresh: { text: string; disabled: boolean } | null;
	message: string | null;
	note: { text: string; inBand: boolean; afterList: boolean } | null;
	bodyText: string;
}

/** Read the bars (of the Agents band or of the Usage window's Limits) with `<html data-theme>` set to `theme` (put back after). */
async function readBars(scope: string, theme: 'light' | 'dark' | null, tokenNames: string[]): Promise<BandFacts> {
	return browser.execute(
		(scopeSel: string, themeArg: string | null, names: string[]) => {
			const html = document.documentElement;
			const before = html.getAttribute('data-theme');
			if (themeArg) html.setAttribute('data-theme', themeArg);
			try {
				const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
				const root = document.querySelector(scopeSel);
				const probe = document.createElement('span');
				(root ?? document.body).appendChild(probe);
				const FALLBACK = 'rgb(1, 2, 3)';
				const tokens: Record<string, string> = {};
				const undefinedTokens: string[] = [];
				for (const name of names) {
					probe.style.setProperty('background-color', `var(${name}, ${FALLBACK})`);
					const v = getComputedStyle(probe).backgroundColor;
					probe.style.removeProperty('background-color');
					if (v === FALLBACK) undefinedTokens.push(name);
					tokens[name] = v;
				}
				probe.remove();
				const q = (el: Element, id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
				const bars = root
					? Array.from(root.querySelectorAll('[data-testid="usage-bar"]')).map((bar) => {
							const track = q(bar, 'usage-bar-track');
							const fill = q(bar, 'usage-bar-fill');
							const mark = q(bar, 'usage-bar-now');
							const used = q(bar, 'usage-bar-used');
							const name = q(bar, 'usage-bar-name');
							const tr = track?.getBoundingClientRect();
							const fr = fill?.getBoundingClientRect();
							const mr = mark?.getBoundingClientRect();
							const ur = used?.getBoundingClientRect();
							return {
								name: collapse(name?.textContent),
								nameWeight: name ? Number(getComputedStyle(name).fontWeight) : 0,
								used: collapse(used?.textContent),
								resets: collapse(q(bar, 'usage-bar-resets')?.textContent),
								nowText: q(bar, 'usage-bar-now-text') ? collapse(q(bar, 'usage-bar-now-text')!.textContent) : null,
								track: track && tr ? { left: tr.left, width: tr.width, color: getComputedStyle(track).backgroundColor } : null,
								fill: fill && fr ? { width: fr.width, color: getComputedStyle(fill).backgroundColor } : null,
								mark: mr ? { center: mr.left + mr.width / 2 } : null,
								usedBox: used && ur ? { left: ur.left, right: ur.right, clipped: used.scrollWidth > used.clientWidth + 1 } : null,
							};
						})
					: [];
				const band = document.querySelector('[data-testid="usage-band"]');
				const note = document.querySelector('[data-testid="usage-relay-note"]');
				const machines = Array.from(document.querySelectorAll('[data-testid="agents-machine"]'));
				const lastMachine = machines[machines.length - 1];
				const refresh = (root ?? document).querySelector('[data-testid="usage-refresh"], [data-testid="usage-window-refresh"]') as HTMLButtonElement | null;
				const bandRect = band?.getBoundingClientRect();
				return {
					theme: html.getAttribute('data-theme'),
					tokens,
					undefinedTokens,
					bars,
					pace: document.querySelector('[data-testid="usage-pace"]') ? collapse(document.querySelector('[data-testid="usage-pace"]')!.textContent) : null,
					bandText: collapse(band?.textContent),
					bandBox: bandRect ? { left: bandRect.left, right: bandRect.right } : null,
					updated: (root ?? document).querySelector('[data-testid="usage-limits-updated"]') ? collapse((root ?? document).querySelector('[data-testid="usage-limits-updated"]')!.textContent) : null,
					refresh: refresh ? { text: collapse(refresh.textContent), disabled: refresh.disabled } : null,
					message: (root ?? document).querySelector('[data-testid="usage-limits-message"]') ? collapse((root ?? document).querySelector('[data-testid="usage-limits-message"]')!.textContent) : null,
					note: note
						? {
								text: collapse(note.textContent),
								inBand: band !== null && band.contains(note),
								afterList: lastMachine !== undefined && (lastMachine.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
							}
						: null,
					bodyText: document.body.innerText,
				};
			} finally {
				if (themeArg) {
					if (before === null) html.removeAttribute('data-theme');
					else html.setAttribute('data-theme', before);
				}
			}
		},
		scope,
		theme,
		tokenNames,
	) as Promise<BandFacts>;
}

const ALL_TOKENS = [...Object.values(BAR_TOKEN), ...GREY_TOKENS];

/** Judge the bars against the fixtures (the words, the widths, the mark, the colours), in one theme. */
function judgeBars(gate: string, where: string, r: BandFacts, ex: Expect): void {
	judge(gate, `${where}: three bars in /cost's order with their names and % words`, JSON.stringify(r.bars.map((b) => [b.name, b.used])) === JSON.stringify(ex.bars.map((b) => [b.name, b.used_text])), {
		bars: r.bars.map((b) => [b.name, b.used]),
	});
	judge(gate, `${where}: every bar says Resets ${ex.resets}`, r.bars.length > 0 && r.bars.every((b) => b.resets === `Resets ${ex.resets}`), { resets: r.bars.map((b) => b.resets) });
	const before = weekNow(ex.reset_ms);
	const okDay = (t: string | null) => t !== null && [before.day, weekNow(ex.reset_ms, Date.now() + 60_000).day].some((d) => t === `Now: day ${d} of 7`);
	judge(gate, `${where}: every bar says Now: day ${before.day} of 7`, r.bars.length > 0 && r.bars.every((b) => okDay(b.nowText)), { nowTexts: r.bars.map((b) => b.nowText), expected: before.day });
	judge(gate, `${where}: every bar's name is bold`, r.bars.every((b) => b.nameWeight >= 600), { weights: r.bars.map((b) => b.nameWeight) });
	if (r.undefinedTokens.length) judge(gate, `${where}: the colour tokens are defined in the window`, false, { undefined: r.undefinedTokens });
	r.bars.forEach((b, i) => {
		const want = ex.bars[i];
		if (!want) return;
		const ratio = b.track && b.fill && b.track.width > 0 ? b.fill.width / b.track.width : null;
		judge(gate, `${where}: ${b.name}: the used part is ${want.used}% of the track`, ratio !== null && Math.abs(ratio - want.used / 100) <= 0.015, { ratio, track: b.track, fill: b.fill });
		const at = b.mark && b.track && b.track.width > 0 ? (b.mark.center - b.track.left) / b.track.width : null;
		judge(gate, `${where}: ${b.name}: the now mark is at the week's elapsed part`, at !== null && Math.abs(at - weekNow(ex.reset_ms).fraction) <= 0.02, {
			at,
			expected: weekNow(ex.reset_ms).fraction,
		});
		const token = BAR_TOKEN[want.color]!;
		judge(gate, `${where}: ${b.name}: the used part is ${token}`, b.fill !== null && b.fill.color === r.tokens[token], { fill: b.fill?.color, token: r.tokens[token] });
		const grey = GREY_TOKENS.filter((t) => r.tokens[t] === b.track?.color);
		judge(gate, `${where}: ${b.name}: the rest of the track is a grey token, not the used colour`, b.track !== null && grey.length > 0 && b.track.color !== b.fill?.color, {
			track: b.track?.color,
			matches: grey,
		});
	});
}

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
			if (!el) return false;
			el.value = v;
			el.dispatchEvent(new Event('change', { bubbles: true }));
			el.dispatchEvent(new Event('input', { bubbles: true }));
			return el.value === v;
		},
		id,
		value,
	);
}

interface UsageFacts {
	total: string;
	sessions: string;
	chartTag: string | null;
	viewBox: string | null;
	points: number;
	providers: string[];
	totals: Record<string, string>;
	types: Record<string, string>;
	breakdown: Array<{ name: string; cost: string; share: string; tokens: string }>;
	unpricedNote: string | null;
	text: string;
}
async function readUsage(): Promise<UsageFacts> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const t = (id: string) => collapse(document.querySelector(`[data-testid="${id}"]`)?.textContent);
		const chart = document.querySelector('[data-testid="usage-chart"]');
		const totals: Record<string, string> = {};
		for (const k of ['processed', 'cached-input', 'uncached-input', 'output', 'cache-savings']) totals[k] = t(`usage-totals-${k}`);
		const types: Record<string, string> = {};
		for (const k of ['input', 'cache-read', 'cache-write', 'output']) types[k] = t(`usage-type-${k}`);
		return {
			total: t('usage-total'),
			sessions: t('usage-total-sessions'),
			chartTag: chart ? chart.tagName.toLowerCase() : null,
			viewBox: chart?.getAttribute('viewBox') ?? null,
			points: document.querySelectorAll('[data-testid="usage-chart-point"]').length,
			providers: Array.from(document.querySelectorAll('[data-testid="usage-provider-row"]')).map((r) => r.getAttribute('data-provider') ?? ''),
			totals,
			types,
			breakdown: Array.from(document.querySelectorAll('[data-testid="usage-breakdown-row"]')).map((r) => ({
				name: collapse(r.querySelector('[data-testid="usage-breakdown-name"]')?.textContent),
				cost: collapse(r.querySelector('[data-testid="usage-breakdown-cost"]')?.textContent),
				share: collapse(r.querySelector('[data-testid="usage-breakdown-share"]')?.textContent),
				tokens: collapse(r.querySelector('[data-testid="usage-breakdown-tokens"]')?.textContent),
			})),
			unpricedNote: document.querySelector('[data-testid="usage-unpriced-note"]') ? t('usage-unpriced-note') : null,
			text: document.body.innerText,
		};
	}) as Promise<UsageFacts>;
}

/** Wait until the sessions read `sessions` and the total holds `tokens` (null = not looked at). */
async function waitUsage(sessions: string | null, tokens: string | null, timeout = 20_000): Promise<boolean> {
	return browser
		.waitUntil(
			async () =>
				browser.execute(
					(s: string | null, t: string | null) => {
						const sessionsNow = (document.querySelector('[data-testid="usage-total-sessions"]')?.textContent ?? '').replace(/\s+/g, ' ').trim();
						const totalNow = document.querySelector('[data-testid="usage-total"]')?.textContent ?? '';
						return (s === null || sessionsNow === s) && (t === null || totalNow.includes(t));
					},
					sessions,
					tokens,
				),
			{ timeout, interval: 300 },
		)
		.then(() => true)
		.catch(() => false);
}

/** Press, then wait until the sessions read `sessions` (the answer for the new choice has come). */
async function pressAndWait(id: string, sessions: string): Promise<boolean> {
	if (!(await clickTestId(id))) return false;
	return waitUsage(sessions, null);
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

const innerWidth = (): Promise<number> => browser.execute(() => window.innerWidth);
async function setInnerWidth(target: number): Promise<number> {
	const rect = await browser.getWindowRect();
	const inner = await innerWidth();
	const scale = inner > 0 ? rect.width / inner : 1;
	await browser.setWindowRect(null, null, Math.round(target * scale), rect.height);
	const deadline = Date.now() + 2_000;
	let now = await innerWidth();
	while (Math.abs(now - target) > 2 && Date.now() < deadline) {
		await browser.pause(100);
		now = await innerWidth();
	}
	await browser.pause(150);
	return innerWidth();
}

// --- the run -------------------------------------------------------------------------------------

describe('要件104 gate: the usage bars of the Agents window and the Usage window', function () {
	this.timeout(480_000);
	let ex: Expect | null = null;
	let opened = false;
	let usageOpen = false;

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		try {
			ex = readExpect();
		} catch (e) {
			judge('setup', 'the req104 fixtures are there (<home>/.req94s2b/req104-expect.json)', false, { home: FX_HOME, error: String(e) });
		}
		fact('setup', 'the app is up with the req94s2b + req104 fixtures', { home: FX_HOME, expect: ex, pid: appPid(), costRuns: costRuns() });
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

	it('G0: the Agents window opens', async () => {
		opened = await openAgentsWindow('G0');
	});

	it('B: the bars — words, widths, the now mark, the colours of the pace, the sentence; no five-hour, no Estimated; the relay note under the list', async () => {
		if (!opened || !ex) throw new Error('the Agents window did not open / no fixtures');
		const came = await waitInPage(() => document.querySelectorAll('[data-testid="usage-bar"]').length >= 3, 30_000);
		judge('B', 'the bars come (usage_limits agents_shown ran /cost)', came);
		await browser.pause(500);
		judge('B', '/cost ran once for showing the window', costRuns() === 1, { costRuns: costRuns() });
		for (const theme of [null, 'light', 'dark'] as const) {
			const r = await readBars('[data-testid="usage-band"]', theme, ALL_TOKENS);
			judgeBars('B', `band, ${theme === null ? `as shown (data-theme=${r.theme ?? 'none'})` : `data-theme=${theme}`}`, r, ex);
			if (theme !== null) continue;
			const paceRe = new RegExp(`^At this pace you'll run out (today|tomorrow|on (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)) (morning|afternoon|evening|night), before ${ex.reset_weekday}'s reset\\.$`);
			judge('B', 'the pace sentence (all models 67% runs out before the reset)', r.pace !== null && paceRe.test(r.pace), { pace: r.pace });
			judge('B', 'no five-hour limit and no Estimated total in the band', !/5-hour|Estimated/.test(r.bandText), { band: r.bandText });
			judge('B', 'Updated … ago and Refresh in the band', r.updated !== null && /^Updated .+ ago$/.test(r.updated) && r.refresh?.text === 'Refresh', { updated: r.updated, refresh: r.refresh });
			judge('B', 'the relay note is under the list, not in the band (no relay in this gate)', r.note !== null && !r.note.inBand && r.note.afterList && r.note.text.includes('Per-session cost and context need the status line relay.') && r.note.text.includes('Connect…'), { note: r.note });
			judge('B', 'no SECRET marker on screen', ex.markers.every((m) => !r.bodyText.includes(m)));
		}
		for (const theme of ['light', 'dark'] as const) fact('B', `screenshot, Agents window, data-theme=${theme}`, { file: await shotIn(theme, `req104-agents-${theme}`) });
	});

	it('N: in a narrow window every % word stays whole inside the band', async () => {
		if (!opened || !ex) throw new Error('the Agents window did not open / no fixtures');
		const rect0 = await browser.getWindowRect();
		try {
			for (const width of [420, 320, 260]) {
				const got = await setInnerWidth(width);
				const r = await readBars('[data-testid="usage-band"]', null, ALL_TOKENS);
				const bad = r.bars.filter((b) => !b.usedBox || b.usedBox.clipped || !r.bandBox || b.usedBox.left < r.bandBox.left - 0.5 || b.usedBox.right > r.bandBox.right + 0.5);
				judge('N', `width ${got}: every NN% used is whole inside the band`, r.bars.length === 3 && bad.length === 0, { bad: bad.map((b) => [b.used, b.usedBox]), band: r.bandBox });
			}
		} finally {
			await browser.setWindowRect(rect0.x, rect0.y, rect0.width, rect0.height).catch(() => undefined);
			await browser.pause(300);
		}
	});

	it('R: Refresh runs /cost once more', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		const before = costRuns();
		judge('R', 'Refresh is pressed', await clickTestId('usage-refresh'));
		const ran = await browser
			.waitUntil(async () => costRuns() === before + 1, { timeout: 30_000, interval: 300 })
			.then(() => true)
			.catch(() => false);
		judge('R', '/cost ran once more', ran, { before, after: costRuns() });
		await waitInPage(() => !(document.querySelector('[data-testid="usage-refresh"]') as HTMLButtonElement | null)?.disabled, 30_000);
	});

	it('O: pressing the bars opens the Usage window — one; pressed again it is brought forward, still one', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		judge('O', 'the Usage window is not there before the press', (await handlesOf(USAGE_LABEL)) === 0, { handles: await browser.getWindowHandles() });
		judge('O', 'the bars are pressed (webdriver click in the page)', await clickTestId('usage-bars'));
		usageOpen = await browser
			.waitUntil(async () => (await handlesOf(USAGE_LABEL)) === 1, { timeout: 20_000, interval: 300 })
			.then(() => true)
			.catch(() => false);
		judge('O', 'one window labelled "usage" after the first press', usageOpen, { handles: await browser.getWindowHandles() });
		const pid = appPid();
		let ax = pid !== null ? axWindows(pid) : null;
		if (ax) judge('O', 'one AX window titled Usage', ax.filter((w) => w.title === USAGE_TITLE).length === 1, { ax });
		else fact('O', 'no AX (axtool / VELLIS_GATE_BIN): the windows are counted through webdriver only', {});
		// another window of the app in front, then press again
		if (pid !== null && ax) {
			const agents = ax.find((w) => w.title === 'Agents');
			if (agents) fact('O', 'the Agents window raised (AX) before the second press', { out: axRaise(pid, agents.index) });
			await browser.pause(500);
		}
		await browser.switchToWindow(AGENTS_LABEL);
		judge('O', 'the bars are pressed again', await clickTestId('usage-bars'));
		await browser.pause(1500);
		judge('O', 'still one window labelled "usage"', (await handlesOf(USAGE_LABEL)) === 1, { handles: await browser.getWindowHandles() });
		if (pid !== null) {
			ax = axWindows(pid);
			const usage = ax?.filter((w) => w.title === USAGE_TITLE) ?? [];
			judge('O', 'still one AX window titled Usage, and it is the main window again', usage.length === 1 && usage[0]!.main, { ax });
		}
	});

	it('U: the Usage window — periods, Cost / Tokens, providers change the totals, the graph, Totals, Tokens by type and the Breakdown', async () => {
		if (!usageOpen || !ex) throw new Error('the Usage window did not open / no fixtures');
		await browser.switchToWindow(USAGE_LABEL);
		const view = await waitInPage(() => document.querySelector('[data-testid="usage-window-view"]') !== null, 20_000);
		if (!judge('U', 'the Usage window shows its view', view, { url: await browser.getUrl().catch(() => null) })) return;
		const rep = ex.reports;

		judge('U', 'Tokens is pressed', await clickTestId('usage-mode-tokens'));
		judge('U', '7 days: the answer comes', await pressAndWait('usage-period-7d', rep['7d-all']!.sessions));
		let u = await readUsage();
		judge('U', `7 days, Tokens: total ${rep['7d-all']!.tokens}, ${rep['7d-all']!.sessions}`, u.total.includes(rep['7d-all']!.tokens) && u.sessions === rep['7d-all']!.sessions, { total: u.total, sessions: u.sessions });
		judge('U', '7 days: the graph is an SVG with a viewBox and 7 points', u.chartTag === 'svg' && !!u.viewBox && u.points === 7, { chartTag: u.chartTag, viewBox: u.viewBox, points: u.points });
		judge('U', 'Claude Code and Codex apart', JSON.stringify(u.providers) === JSON.stringify(['claude', 'codex']), { providers: u.providers });
		judge('U', 'Totals: Processed is the total', u.totals.processed!.includes(rep['7d-all']!.tokens), { totals: u.totals });
		judge('U', 'Totals and Tokens by type are all filled', Object.values(u.totals).every((v) => v.length > 0) && Object.values(u.types).every((v) => v.length > 0), { totals: u.totals, types: u.types });
		judge('U', 'Cache savings says Estimated', u.totals['cache-savings']!.includes('Estimated'), { savings: u.totals['cache-savings'] });
		judge('U', 'Breakdown by model is pressed', await clickTestId('usage-breakdown-model'));
		u = await readUsage();
		judge('U', 'Breakdown by model: the three models of the week', JSON.stringify(u.breakdown.map((b) => b.name).sort()) === JSON.stringify([...ex.models_7d].sort()), { breakdown: u.breakdown });
		const unpriced = u.breakdown.find((b) => b.name === ex!.unpriced_model);
		judge('U', `${ex.unpriced_model} has no price: —`, unpriced?.cost === '—', { row: unpriced });
		judge('U', 'Breakdown by day is pressed', await clickTestId('usage-breakdown-day'));
		u = await readUsage();
		judge('U', 'Breakdown by day: the days with numbers (an hour ago, 2 and 3 days ago)', u.breakdown.length >= 2 && u.breakdown.length <= 4, { breakdown: u.breakdown });
		fact('U', 'screenshot, Usage window, Tokens, 7 days', { file: await shot('req104-usage-tokens') });

		judge('U', 'Cost is pressed', await clickTestId('usage-mode-cost'));
		await browser.pause(300);
		u = await readUsage();
		judge('U', `7 days, Cost: ${rep['7d-all']!.cost}`, u.total.includes(rep['7d-all']!.cost!), { total: u.total });
		judge('U', 'the note of the model without a price', u.unpricedNote !== null && u.unpricedNote.startsWith('Some models have no price'), { note: u.unpricedNote });
		fact('U', 'screenshot, Usage window, Cost, 7 days', { file: await shot('req104-usage-cost') });

		judge('U', '30 days: the answer comes', await pressAndWait('usage-period-30d', rep['30d-all']!.sessions));
		u = await readUsage();
		judge('U', `30 days, Cost: ${rep['30d-all']!.cost}; 30 points`, u.total.includes(rep['30d-all']!.cost!) && u.points === 30, { total: u.total, points: u.points });
		judge('U', 'Tokens is pressed', await clickTestId('usage-mode-tokens'));
		await browser.pause(300);
		u = await readUsage();
		judge('U', `30 days, Tokens: ${rep['30d-all']!.tokens}`, u.total.includes(rep['30d-all']!.tokens), { total: u.total });

		judge('U', 'Past 24h: the answer comes', await pressAndWait('usage-period-24h', rep['24h-all']!.sessions));
		u = await readUsage();
		judge('U', `Past 24h, Tokens: ${rep['24h-all']!.tokens}; 24 points`, u.total.includes(rep['24h-all']!.tokens) && u.points === 24, { total: u.total, points: u.points });

		judge('U', '7 days again', await pressAndWait('usage-period-7d', rep['7d-all']!.sessions));
		judge('U', 'Claude Code only is chosen', await chooseOption('usage-provider', 'claude'));
		const claudeOnly = await waitUsage(rep['7d-claude']!.sessions, rep['7d-claude']!.tokens);
		u = await readUsage();
		judge('U', `Claude Code only: ${rep['7d-claude']!.tokens}, ${rep['7d-claude']!.sessions}`, claudeOnly, { total: u.total, sessions: u.sessions, providers: u.providers });
		judge('U', 'Codex only is chosen', await chooseOption('usage-provider', 'codex'));
		const codexOnly = await waitUsage(null, rep['7d-codex']!.tokens);
		u = await readUsage();
		judge('U', `Codex only: ${rep['7d-codex']!.tokens}, ${rep['7d-codex']!.sessions}`, codexOnly && u.sessions === rep['7d-codex']!.sessions, { total: u.total, sessions: u.sessions, providers: u.providers });
		judge('U', 'This Mac is chosen (stage 1: the same numbers)', await chooseOption('usage-environment', 'local'));
		await browser.pause(800);
		u = await readUsage();
		judge('U', 'This Mac: the same as All environments', u.total.includes(rep['7d-codex']!.tokens), { total: u.total });
		await chooseOption('usage-provider', 'all');
		await chooseOption('usage-environment', 'all');
		judge('U', 'no SECRET marker on the Usage window', ex.markers.every((m) => !u.text.includes(m)));
	});

	it('L: Limits — the bars and the whole /cost text as text; Refresh there runs /cost once more', async () => {
		if (!usageOpen || !ex) throw new Error('the Usage window did not open / no fixtures');
		await browser.switchToWindow(USAGE_LABEL);
		judge('L', 'Limits is pressed', await clickTestId('usage-mode-limits'));
		const came = await waitInPage(() => document.querySelectorAll('[data-testid="usage-limits"] [data-testid="usage-bar"]').length >= 3, 30_000);
		judge('L', 'the three bars in Limits', came);
		for (const theme of [null, 'light', 'dark'] as const) {
			const r = await readBars('[data-testid="usage-limits"]', theme, ALL_TOKENS);
			judgeBars('L', `Limits, ${theme === null ? `as shown (data-theme=${r.theme ?? 'none'})` : `data-theme=${theme}`}`, r, ex);
		}
		const pre = await browser.execute(() => {
			const el = document.querySelector('[data-testid="usage-cost-text"]');
			return el
				? { tag: el.tagName, text: el.textContent ?? '', elements: el.querySelectorAll('*').length, font: getComputedStyle(el).fontFamily, whiteSpace: getComputedStyle(el).whiteSpace }
				: null;
		});
		judge('L', 'the whole /cost text, letter for letter', pre !== null && pre.text === ex.full_text, { got: pre?.text, want: ex.full_text });
		judge('L', 'in a <pre>, monospace, no element inside (<b> is text)', pre !== null && pre.tag === 'PRE' && pre.elements === 0 && /mono|menlo|courier|sf mono/i.test(pre.font), { pre: pre && { tag: pre.tag, elements: pre.elements, font: pre.font, whiteSpace: pre.whiteSpace } });
		const before = costRuns();
		judge('L', 'Refresh is pressed', await clickTestId('usage-window-refresh'));
		const ran = await browser
			.waitUntil(async () => costRuns() === before + 1, { timeout: 30_000, interval: 300 })
			.then(() => true)
			.catch(() => false);
		judge('L', 'Refresh in Limits ran /cost once more', ran, { before, after: costRuns() });
		fact('L', 'screenshot, Usage window, Limits', { file: await shot('req104-usage-limits') });
	});

	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails, costRuns: costRuns() });
		if (fails.length > 0) throw new Error(`req104 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
