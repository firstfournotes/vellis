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
 *   - B   the band (要件117: one line of pairs): three pairs (name, bar, %) in /cost's order — `All` / `Fable` / `Opus`,
 *         `67%` / `18%` / `96%`, the full name, `Resets …` and `Now: day N of 7` in each pair's title; `/cost` ran once for
 *         the window being shown (the fake's log); the used part's width is its % of the track; the now mark at the week's
 *         elapsed part; the used part's colour is the token of its pace (yellow / blue / red) and the track a grey token,
 *         as shown / light / dark; the bar 6px high; the name bold; ⚠ on All only, --color-warning, the pace sentence
 *         (`… before <weekday>'s reset.`) in its title; no `usage-pace` line; no `used` / `limit` / `Resets` / `Now: day`
 *         words, no `5-hour`, no `Estimated` in the band; the relay note under the list (not connected); the short age
 *         (`now` / `Nm` / `Nh` / `Nd`, its title `Updated … ago`) and ↻ (aria-label Refresh) at the right end; the bars of a
         line equally wide (within 1.5px) and their now marks at the same x on them (契約1)
 *   - N   narrow window (the window's own minimum width is 320px): every `NN%` and ↻ still whole inside the band, every
 *         bar at least 88px (Issue #1090: 88px since 由谷's choice; 64px before, 48px first), a pair never split over two lines, the pairs of a line equally wide, and the bars of a line
         equally wide with their now marks at the same x (契約1)
 *   - H   要件117 AC-117-7 (Issue #1090 with the 88px bar: one line at 480px; first 400px, then 440px), two bars (the fake
 *         answers two limits for a while): at 480px the band is one line, at most 40px
 *         high; the same with the age written as `now` / `59m` / `23h` while measured (the widest ages; the age whole in
 *         the band); the same again with the list overflowing (the view's scrollbar, 8px, takes room from the band) and
 *         with the band held at 472px (480 less the scrollbar), the band's width kept as a fact; at 440px (the window's
 *         default width) and at 400px the pairs wrap pair by pair (two lines, one pair each; also with the age written as
 *         `1h` / `1d` / `1m`, the narrowest ages; the ⚠ on All and the age shown, which the wrap needs);
 *         at 300px (the view held at 300px: the window does not go below 320px) every bar is still 88px or more and
 *         the pairs wrap pair by pair; the % and ↻ never hidden; the bars of a line equally wide, their now marks at the
         same x (契約1), and at 480px (N 480, H 480) some line holds two pairs; at 440px (B as shown, N 440) the three pairs
         wrap one per line. Then the three limits again
 *   - R   ↻ (aria-label Refresh): `/cost` runs once more (the fake's log)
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
	/** 要件117: the short name in the band (`All`, `Fable`) and the % (`67%`). */
	short: string;
	percent: string;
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
	/** 要件117 AC-117-7: the names of the two limits of cost-two.json. */
	two_bars: string[];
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
/** 要件117: the ⚠ of the band. */
const WARN_TOKEN = '--color-warning';
// 2026-12-20 Issue #1090 で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は 48(棒の最小幅 48px。契約7・起案時判断 (d))。今は 64。
// 2026-12-20 Issue #1090(由谷が 88px を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は 64。今は 88。
const MIN_TRACK_PX = 88;
/**
 * 要件117 AC-117-7(Issue #1090): a window this wide puts two pairs, the age and ↻ on one line, also with the list's scrollbar.
 * 2026-12-20 Issue #1090(由谷が 88px を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は 440(既定の幅)。今は 480
 * (棒 88px では 1 行に帯が 454.4〜464.5px 要る。480px の窓ならスクロールバーで帯が 472px でも入る)。
 */
const ONE_LINE_PX = 480;
/** 要件117 AC-117-7(Issue #1090): the window's default width (src-tauri/src/agents/window.rs DEFAULT_WIDTH). With the 88px bar it wraps the pairs. */
const DEFAULT_PX = 440;
/**
 * 要件117 AC-117-7(Issue #1090): windows this wide wrap the two pairs, pair by pair.
 * 2026-12-20 Issue #1090(由谷が 88px を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は 400 だけ。今は既定の 440 と 400。
 */
const WRAP_PXS = [DEFAULT_PX, 400] as const;

// --- 要件117: the band of pairs ---------------------------------------------------------------------

interface Box {
	left: number;
	right: number;
	top: number;
	bottom: number;
	width: number;
	height: number;
}
interface PairFacts {
	fullName: string;
	title: string;
	name: string;
	nameWeight: number;
	percent: string;
	box: Box;
	nameBox: Box | null;
	percentBox: { box: Box; clipped: boolean } | null;
	track: { box: Box; color: string } | null;
	fill: { width: number; color: string } | null;
	mark: { center: number } | null;
	warn: { text: string; title: string; color: string; box: Box } | null;
}
interface PairBandFacts {
	theme: string | null;
	tokens: Record<string, string>;
	undefinedTokens: string[];
	pairs: PairFacts[];
	paceLine: boolean;
	oldBars: number;
	bandText: string;
	bandBox: Box | null;
	updated: { text: string; title: string; color: string; box: Box } | null;
	refresh: { text: string; label: string | null; disabled: boolean; box: Box; clipped: boolean } | null;
	note: { text: string; inBand: boolean; afterList: boolean } | null;
	bodyText: string;
	/** The text the age was written as while measured (readPairs' `ageAs`); null when not asked or there was no age to write. */
	ageSet: string | null;
	/**
	 * Issue #1090(2026-12-20): when the age was written as `ageAs`, its text right before the writing and right after it was
	 * put back (inside the same browser.execute, so the clock cannot change it in between), and whether the age element still
	 * holds that one text node (Svelte's). null when the age was not written.
	 */
	ageBack: { before: string; after: string; sameNode: boolean } | null;
}

/**
 * Read the band of pairs of the Agents window with `<html data-theme>` set to `theme` (put back after).
 * `ageAs` (要件117 AC-117-7, the widest ages): the window's clock cannot be moved, so while measuring — inside this one
 * browser.execute, before Svelte can draw again — the text node of the age (`usage-limits-updated`) is written as
 * `ageAs` (e.g. `59m`), then put back. What is measured is the band with that text in place of the real one.
 */
async function readPairs(theme: 'light' | 'dark' | null, tokenNames: string[], ageAs: string | null = null): Promise<PairBandFacts> {
	return browser.execute(
		(themeArg: string | null, names: string[], ageArg: string | null) => {
			const html = document.documentElement;
			const before = html.getAttribute('data-theme');
			if (themeArg) html.setAttribute('data-theme', themeArg);
			let ageNode: Text | null = null;
			let ageEl: Element | null = null;
			let ageWas = '';
			type AgeBack = { before: string; after: string; sameNode: boolean };
			let out: { ageBack: AgeBack | null } | null = null;
			try {
				const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
				const boxOf = (el: Element) => {
					const r = el.getBoundingClientRect();
					return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
				};
				const band = document.querySelector('[data-testid="usage-band"]');
				if (ageArg !== null) {
					// Write the age's own text node (Svelte keeps it), not textContent (that would put a new node in its place).
					ageEl = band?.querySelector('[data-testid="usage-limits-updated"]') ?? null;
					const node = ageEl && ageEl.childNodes.length === 1 && ageEl.firstChild?.nodeType === Node.TEXT_NODE ? (ageEl.firstChild as Text) : null;
					if (node) {
						ageWas = node.data;
						node.data = ageArg;
						ageNode = node;
					}
				}
				const probe = document.createElement('span');
				(band ?? document.body).appendChild(probe);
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
				const pairs = band
					? Array.from(band.querySelectorAll('[data-testid="usage-pair"]')).map((pair) => {
							const name = q(pair, 'usage-pair-name');
							const percent = q(pair, 'usage-pair-percent');
							const track = q(pair, 'usage-pair-track');
							const fill = q(pair, 'usage-pair-fill');
							const mark = q(pair, 'usage-pair-now');
							const warn = q(pair, 'usage-pair-warn');
							const mr = mark?.getBoundingClientRect();
							return {
								fullName: pair.getAttribute('data-bar-name') ?? '',
								title: pair.getAttribute('title') ?? '',
								name: collapse(name?.textContent),
								nameWeight: name ? Number(getComputedStyle(name).fontWeight) : 0,
								percent: collapse(percent?.textContent),
								box: boxOf(pair),
								nameBox: name ? boxOf(name) : null,
								percentBox: percent ? { box: boxOf(percent), clipped: percent.scrollWidth > percent.clientWidth + 1 } : null,
								track: track ? { box: boxOf(track), color: getComputedStyle(track).backgroundColor } : null,
								fill: fill ? { width: fill.getBoundingClientRect().width, color: getComputedStyle(fill).backgroundColor } : null,
								mark: mr ? { center: mr.left + mr.width / 2 } : null,
								warn: warn ? { text: collapse(warn.textContent), title: warn.getAttribute('title') ?? '', color: getComputedStyle(warn).color, box: boxOf(warn) } : null,
							};
						})
					: [];
				const note = document.querySelector('[data-testid="usage-relay-note"]');
				const machines = Array.from(document.querySelectorAll('[data-testid="agents-machine"]'));
				const lastMachine = machines[machines.length - 1];
				const updated = band?.querySelector('[data-testid="usage-limits-updated"]') as HTMLElement | null;
				const refresh = band?.querySelector('[data-testid="usage-refresh"]') as HTMLButtonElement | null;
				// the token of a colour, read through `color` (the ⚠ and the age are text)
				const result = {
					theme: html.getAttribute('data-theme'),
					tokens,
					undefinedTokens,
					pairs,
					paceLine: document.querySelector('[data-testid="usage-pace"]') !== null && (band?.contains(document.querySelector('[data-testid="usage-pace"]')) ?? false),
					oldBars: band ? band.querySelectorAll('[data-testid="usage-bar"]').length : 0,
					bandText: collapse(band?.textContent),
					bandBox: band ? boxOf(band) : null,
					updated: updated ? { text: collapse(updated.textContent), title: updated.getAttribute('title') ?? '', color: getComputedStyle(updated).color, box: boxOf(updated) } : null,
					refresh: refresh
						? { text: collapse(refresh.textContent), label: refresh.getAttribute('aria-label'), disabled: refresh.disabled, box: boxOf(refresh), clipped: refresh.scrollWidth > refresh.clientWidth + 1 }
						: null,
					note: note
						? {
								text: collapse(note.textContent),
								inBand: band !== null && band.contains(note),
								afterList: lastMachine !== undefined && (lastMachine.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
							}
						: null,
					bodyText: document.body.innerText,
					ageSet: ageNode !== null ? ageArg : null,
					ageBack: null as AgeBack | null,
				};
				out = result;
				return result;
			} finally {
				if (ageNode !== null && ageNode.data === ageArg) ageNode.data = ageWas;
				// Issue #1090: what the age reads right after it was put back (the returned object is filled in here, before it leaves).
				if (out !== null && ageNode !== null) {
					const node: Text = ageNode;
					out.ageBack = { before: ageWas, after: node.data, sameNode: ageEl !== null && ageEl.childNodes.length === 1 && ageEl.firstChild === node };
				}
				if (themeArg) {
					if (before === null) html.removeAttribute('data-theme');
					else html.setAttribute('data-theme', before);
				}
			}
		},
		theme,
		tokenNames,
		ageAs,
	) as Promise<PairBandFacts>;
}

/** A colour token as `color` computes it (the tokens above are read through `background-color`: the same rgb). */
async function tokenAsColor(name: string): Promise<string> {
	return browser.execute((n: string) => {
		const probe = document.createElement('span');
		document.body.appendChild(probe);
		probe.style.setProperty('color', `var(${n})`);
		const v = getComputedStyle(probe).color;
		probe.remove();
		return v;
	}, name);
}

const centerY = (b: Box) => (b.top + b.bottom) / 2;
/** The lines of the band: pairs whose middles are within 4px of each other share a line. */
function linesOf(pairs: PairFacts[]): PairFacts[][] {
	const lines: PairFacts[][] = [];
	for (const p of pairs) {
		const line = lines.find((l) => Math.abs(centerY(l[0]!.box) - centerY(p.box)) <= 4);
		if (line) line.push(p);
		else lines.push([p]);
	}
	return lines;
}
/** A pair is whole on one line: its name, bar and % share the middle of the pair (no wrap inside a pair). */
function pairWhole(p: PairFacts): boolean {
	if (!p.nameBox || !p.track || !p.percentBox) return false;
	const mid = centerY(p.box);
	return [p.nameBox, p.track.box, p.percentBox.box].every((b) => Math.abs(centerY(b) - mid) <= 4 && b.height <= 30);
}
function inside(b: Box, outer: Box): boolean {
	return b.left >= outer.left - 0.5 && b.right <= outer.right + 0.5 && b.top >= outer.top - 0.5 && b.bottom <= outer.bottom + 0.5;
}
const shortAge = /^(now|\d+m|\d+h|\d+d)$/;

/**
 * Issue #1090(2026-12-20。/verify の気づきで足した。判定を強めるだけ): the wrap at 400px holds only with the ⚠ on All and the
 * age in the band (without the ⚠ the band needs 380.3〜390.1px for one line), so where it is judged, both must be shown.
 * 2026-12-20 Issue #1090(由谷が 88px を選んだ): the same for the wraps at 440px and 400px — with the 88px bar and no ⚠ the band
 * needs 428.0〜438.1px for one line, so a 440px window would hold one line (with the ⚠: 454.4〜464.5px).
 */
function judgeWarnAndAge(where: string, r: PairBandFacts): void {
	const warns = r.pairs.filter((p) => p.warn !== null);
	const all = r.pairs[0];
	judge(
		'H',
		`${where}: the ⚠ on All only (its title the pace sentence) and the age are shown`,
		all !== undefined && all.name === 'All' && warns.length === 1 && all.warn !== null && all.warn.text === '⚠' && /^At this pace you'll run out .+ reset\.$/.test(all.warn.title) && r.updated !== null && shortAge.test(r.updated.text),
		{ warns: r.pairs.map((p) => [p.name, p.warn]), updated: r.updated },
	);
}

/**
 * Issue #1090(2026-12-20。/code-review の指摘で足した。判定を強めるだけ): a measuring with the age written as `ageAs` put the
 * age back — right after the measuring, inside the same browser.execute, its text is the one it had before the writing, and
 * the age element still holds that one text node. The clock cannot change the text in between, so this is exact.
 */
function judgeAgeBack(where: string, r: PairBandFacts): void {
	judge('H', `${where}: the age is put back right after the measuring (the text it had before, the same text node)`, r.ageBack !== null && r.ageBack.after === r.ageBack.before && r.ageBack.sameNode && shortAge.test(r.ageBack.before), {
		ageBack: r.ageBack,
	});
}

/** Judge the band of pairs against the fixtures (the names, the %, the titles, the widths, the mark, the colours), in one theme. */
function judgePairs(gate: string, where: string, r: PairBandFacts, ex: Expect): void {
	judge(gate, `${where}: three pairs in /cost's order with their full names, short names and %`, JSON.stringify(r.pairs.map((p) => [p.fullName, p.name, p.percent])) === JSON.stringify(ex.bars.map((b) => [b.name, b.short, b.percent])), {
		pairs: r.pairs.map((p) => [p.fullName, p.name, p.percent]),
	});
	const before = weekNow(ex.reset_ms);
	const days = [before.day, weekNow(ex.reset_ms, Date.now() + 60_000).day];
	judge(
		gate,
		`${where}: every pair's title is "<full name> · Resets ${ex.resets} · Now: day ${before.day} of 7"`,
		r.pairs.length > 0 && r.pairs.every((p) => days.some((d) => p.title === `${p.fullName} · Resets ${ex.resets} · Now: day ${d} of 7`)),
		{ titles: r.pairs.map((p) => p.title) },
	);
	judge(gate, `${where}: every pair's name is bold`, r.pairs.length > 0 && r.pairs.every((p) => p.nameWeight >= 600), { weights: r.pairs.map((p) => p.nameWeight) });
	judge(gate, `${where}: every bar is 6px high`, r.pairs.length > 0 && r.pairs.every((p) => p.track !== null && Math.abs(p.track.box.height - 6) <= 0.5), { heights: r.pairs.map((p) => p.track?.box.height) });
	if (r.undefinedTokens.length) judge(gate, `${where}: the colour tokens are defined in the window`, false, { undefined: r.undefinedTokens });
	r.pairs.forEach((p, i) => {
		const want = ex.bars[i];
		if (!want) return;
		const tw = p.track?.box.width ?? 0;
		const ratio = p.track && p.fill && tw > 0 ? p.fill.width / tw : null;
		judge(gate, `${where}: ${p.name}: the used part is ${want.used}% of the bar`, ratio !== null && Math.abs(ratio - want.used / 100) <= 0.015, { ratio, track: p.track, fill: p.fill });
		const at = p.mark && p.track && tw > 0 ? (p.mark.center - p.track.box.left) / tw : null;
		judge(gate, `${where}: ${p.name}: the now mark is at the week's elapsed part`, at !== null && Math.abs(at - weekNow(ex.reset_ms).fraction) <= 0.02, { at, expected: weekNow(ex.reset_ms).fraction });
		const token = BAR_TOKEN[want.color]!;
		judge(gate, `${where}: ${p.name}: the used part is ${token}`, p.fill !== null && p.fill.color === r.tokens[token], { fill: p.fill?.color, token: r.tokens[token] });
		const grey = GREY_TOKENS.filter((t) => r.tokens[t] === p.track?.color);
		judge(gate, `${where}: ${p.name}: the rest of the bar is a grey token, not the used colour`, p.track !== null && grey.length > 0 && p.track.color !== p.fill?.color, { track: p.track?.color, matches: grey });
	});
}

/**
 * Judge the size of the band: the % and ↻ whole inside it, every bar at least MIN_TRACK_PX (88px; 64px and 48px before), every pair whole, the pairs of a line
 * equally wide. `shared`: the band is wide enough for two pairs side by side (see judgeBarsEven).
 */
function judgeBandFit(gate: string, where: string, r: PairBandFacts, count: number, shared = false): PairFacts[][] {
	const band = r.bandBox;
	const badPercent = r.pairs.filter((p) => !p.percentBox || p.percentBox.clipped || !band || !inside(p.percentBox.box, band) || p.percentBox.box.width <= 0);
	judge(gate, `${where}: ${count} pairs, every % whole inside the band`, r.pairs.length === count && badPercent.length === 0, { bad: badPercent.map((p) => [p.percent, p.percentBox]), band });
	judge(gate, `${where}: ↻ whole inside the band`, r.refresh !== null && !r.refresh.clipped && band !== null && inside(r.refresh.box, band) && r.refresh.box.width > 0, { refresh: r.refresh, band });
	const narrow = r.pairs.filter((p) => !p.track || p.track.box.width < MIN_TRACK_PX - 0.5);
	judge(gate, `${where}: every bar is ${MIN_TRACK_PX}px or wider`, r.pairs.length === count && narrow.length === 0, { widths: r.pairs.map((p) => p.track?.box.width) });
	judge(gate, `${where}: no pair is split over two lines`, r.pairs.length === count && r.pairs.every(pairWhole), {
		pairs: r.pairs.map((p) => ({ name: p.name, box: p.box, nameBox: p.nameBox, track: p.track?.box, percent: p.percentBox?.box })),
	});
	const lines = linesOf(r.pairs);
	const uneven = lines.filter((l) => l.length > 1 && Math.max(...l.map((p) => p.box.width)) - Math.min(...l.map((p) => p.box.width)) > 1.5);
	judge(gate, `${where}: the pairs of a line are equally wide`, uneven.length === 0, { lines: lines.map((l) => l.map((p) => [p.name, p.box.width])) });
	judgeBarsEven(gate, where, r, shared);
	fact(gate, `${where}: the bars' widths`, { tracks: r.pairs.map((p) => [p.name, p.track?.box.width]), lines: lines.length, bandHeight: band?.height });
	return lines;
}

/**
 * 契約1「全部の棒が同じ幅になり、今の印の位置がそろう」: on every line of two pairs or more, the bars (`usage-pair-track`) are
 * equally wide (within 1.5px) — whatever the short names (`All` / `Fable` / `Opus`), the % (`0%`…`100%`) and the ⚠ —
 * and the now marks sit at the same x from the left of their bars (within 1.5px, and the same part of the bar within 0.01).
 * 要件117 の code-review(2026-12-20)を受けて足した判定(判定を強めるだけ。組の幅が等しい判定はそのまま)。
 * `shared`(reviewer の差し戻し 2026-12-20 で足した。判定を強めるだけ): the band is wide enough for two pairs side by side
 * (AC-117-7: two pairs, the age and ↻ on one line at 480px — 400px, then 440px before the 88px bar of Issue #1090; a pair of the three-bar answer needs no more room than one of
 * the two-bar answer — the same short names, the same `NN%` column, the same ⚠ on All), so some line must hold two pairs or more — else the two
 * judgements above would pass with nothing to compare.
 */
function judgeBarsEven(gate: string, where: string, r: PairBandFacts, shared = false): void {
	const lines = linesOf(r.pairs).filter((l) => l.length > 1);
	if (shared) judge(gate, `${where}: some line holds two pairs or more (the band is wide enough for two)`, lines.length >= 1, { lines: linesOf(r.pairs).map((l) => l.map((p) => [p.name, p.box])) });
	const widths = lines.map((l) => l.map((p) => p.track?.box.width ?? Number.NaN));
	const spread = (xs: number[]) => (xs.some((x) => !Number.isFinite(x)) ? Number.POSITIVE_INFINITY : Math.max(...xs) - Math.min(...xs));
	judge(gate, `${where}: the bars of a line are equally wide (within 1.5px)`, r.pairs.length > 0 && widths.every((w) => spread(w) <= 1.5), {
		lines: lines.map((l) => l.map((p) => [p.name, p.percent, p.warn !== null, p.track?.box.width])),
	});
	const marks = lines.map((l) =>
		l.map((p) => {
			const tw = p.track?.box.width ?? 0;
			if (!p.mark || !p.track || tw <= 0) return { px: Number.NaN, at: Number.NaN };
			const px = p.mark.center - p.track.box.left;
			return { px, at: px / tw };
		}),
	);
	judge(
		gate,
		`${where}: the now marks of a line are at the same x on their bars (within 1.5px)`,
		r.pairs.length > 0 && marks.every((m) => spread(m.map((x) => x.px)) <= 1.5 && spread(m.map((x) => x.at)) <= 0.01),
		{ lines: lines.map((l, i) => l.map((p, j) => [p.name, marks[i]![j]!.px, marks[i]![j]!.at])) },
	);
	fact(gate, `${where}: the lines of two pairs or more`, { lines: lines.length });
}

/** Copy one of the fixtures' answers over the fake's cost.json, press ↻ and wait for `count` pairs. */
async function answerWith(file: 'cost-two.json' | 'cost-three.json', count: number): Promise<boolean> {
	const dir = path.join(FX_HOME, '.req94s2b');
	fs.copyFileSync(path.join(dir, file), path.join(dir, 'cost.json'));
	const ready = await waitInPage(() => !(document.querySelector('[data-testid="usage-refresh"]') as HTMLButtonElement | null)?.disabled, 30_000);
	if (!ready || !(await clickTestId('usage-refresh'))) return false;
	return browser
		.waitUntil(async () => (await browser.execute(() => document.querySelectorAll('[data-testid="usage-band"] [data-testid="usage-pair"]').length)) === count, { timeout: 30_000, interval: 300 })
		.then(() => true)
		.catch(() => false);
}

/** Hold the Agents window's view at `px` wide (the window cannot be narrower than 320px); null puts it back. */
async function holdViewWidth(px: number | null): Promise<number> {
	return browser.execute((w: number | null) => {
		const view = document.querySelector('[data-testid="agents-window-view"]') as HTMLElement | null;
		if (!view) return 0;
		view.style.width = w === null ? '' : `${w}px`;
		view.style.maxWidth = w === null ? '' : `${w}px`;
		view.style.minWidth = w === null ? '' : `${w}px`;
		const band = document.querySelector('[data-testid="usage-band"]');
		return band ? band.getBoundingClientRect().width : 0;
	}, px);
}

interface ScrollFacts {
	/** The height the view was held at (null: put back / nothing overflowed). */
	heldAt: number | null;
	overflows: boolean;
	scrollHeight: number;
	clientHeight: number;
	/** The room the vertical scrollbar takes (offsetWidth − clientWidth − the borders); 0 for an overlay scrollbar. */
	scrollbar: number;
	viewWidth: number;
	bandWidth: number;
}

/**
 * 要件117 AC-117-7(reviewer の差し戻し 2026-12-20): make the list of the Agents window overflow, so the view
 * (`.agents-window-view`, the scrolling element: overflow auto) shows its vertical scrollbar (app.css ::-webkit-scrollbar,
 * 8px) and the band is narrower than the window. The view is held at the first of a few heights that overflows (style
 * height; the window's own height has a floor of 240px — window.rs MIN_HEIGHT — so the window is not lowered); the view
 * is scrolled to the top. false puts it back.
 */
async function holdViewHeight(on: boolean): Promise<ScrollFacts> {
	return browser.execute((hold: boolean) => {
		const view = document.querySelector('[data-testid="agents-window-view"]') as HTMLElement | null;
		const band = document.querySelector('[data-testid="usage-band"]');
		const facts = (heldAt: number | null) => {
			const v = view!;
			const cs = getComputedStyle(v);
			const borders = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0);
			return {
				heldAt,
				overflows: v.scrollHeight > v.clientHeight + 1,
				scrollHeight: v.scrollHeight,
				clientHeight: v.clientHeight,
				scrollbar: v.offsetWidth - v.clientWidth - borders,
				viewWidth: v.getBoundingClientRect().width,
				bandWidth: band ? band.getBoundingClientRect().width : 0,
			};
		};
		if (!view) return { heldAt: null, overflows: false, scrollHeight: 0, clientHeight: 0, scrollbar: 0, viewWidth: 0, bandWidth: 0 };
		const set = (h: number | null) => {
			view.style.height = h === null ? '' : `${h}px`;
			view.style.maxHeight = h === null ? '' : `${h}px`;
			view.style.minHeight = h === null ? '' : `${h}px`;
		};
		if (!hold) {
			set(null);
			return facts(null);
		}
		for (const h of [200, 160, 120, 90, 60]) {
			set(h);
			view.scrollTop = 0;
			if (view.scrollHeight > view.clientHeight + 1) return facts(h);
		}
		set(null);
		return facts(null);
	}, on) as Promise<ScrollFacts>;
}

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

	// 要件117 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-117.md 契約1〜8・AC-117-1〜5・9): 前は帯の UsageBarList の棒
	// (名前の全文・`NN% used`・`Now: day N of 7`・`Resets …` の文字)・`usage-pace` の一文・`Updated … ago` と `Refresh` の文字。
	// 今は組(`All` ・棒・`67%`。全文・Resets・Now は title)・All の ⚠(title に一文)・経過の短い文字と ↻。棒の幅・印・色の期待は同じ。
	// 2026-12-20 足した(判定を強めるだけ。根拠= 契約1「全部の棒が同じ幅になり、今の印の位置がそろう」): 同じ行の棒の幅が等しく
	// (1.5px 以内)、今の印が棒の左から同じ x にあること(judgeBarsEven。N・H は judgeBandFit の中で同じ判定)。
	it('B: the bars — words, widths, the now mark, the colours of the pace, the sentence; no five-hour, no Estimated; the relay note under the list', async () => {
		if (!opened || !ex) throw new Error('the Agents window did not open / no fixtures');
		const came = await waitInPage(() => document.querySelectorAll('[data-testid="usage-band"] [data-testid="usage-pair"]').length >= 3, 30_000);
		judge('B', 'the bars come (usage_limits agents_shown ran /cost)', came);
		await browser.pause(500);
		judge('B', '/cost ran once for showing the window', costRuns() === 1, { costRuns: costRuns() });
		const warnColor = await tokenAsColor(WARN_TOKEN);
		// 2026-12-20 足した(reviewer の差し戻し。判定を強めるだけ): 窓が 400px 以上(既定 440px)なら、2 組が並ぶ行が 1 つはあること
		// (AC-117-7。judgeBarsEven の shared)。400px 未満のときは前提が成り立たないので求めない(幅は fact に残す)。
		// 2026-12-20 Issue #1090 で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は窓が 400px 以上なら求めた。今は既定の 440px
		// (±2px)以上なら求める(棒の最小幅 64px では 2 組と経過と ↻ の 1 行に帯がおよそ 410〜417px 要り、400px では組ごとに折り返すため。
		// 440px ならスクロールバーが出て帯が 432px でも並ぶ)。
		// 2026-12-20 Issue #1090(由谷が 88px を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は既定の 440px(±2px)
		// 以上なら 2 組が並ぶ行を求めた。今は棒 88px で 2 組の 1 行に帯が 454.4〜464.5px 要り、既定の 440px では前提が成り立たない。
		// そこで既定の 440px(±2px)なら、3 組が組ごとに折り返す(3 行・1 行に 1 組)ことと、棒が 88px 以上・% と ↻ が欠けない・組が割れない
		// こと(judgeBandFit)を求め、478px 以上なら 2 組が並ぶ行を求める(どちらでもない幅は fact だけ)。折り返しの前提の ⚠ は下で判定する。
		const shownWidth = await innerWidth();
		fact('B', 'the width of the window as shown', { innerWidth: shownWidth });
		for (const theme of [null, 'light', 'dark'] as const) {
			const r = await readPairs(theme, ALL_TOKENS);
			judgePairs('B', `band, ${theme === null ? `as shown (data-theme=${r.theme ?? 'none'})` : `data-theme=${theme}`}`, r, ex);
			if (theme !== null) continue;
			const shownLines = judgeBandFit('B', 'band, as shown', r, 3, shownWidth >= ONE_LINE_PX - 2);
			if (Math.abs(shownWidth - DEFAULT_PX) <= 2) {
				judge('B', `band, as shown (width ${shownWidth}): the three pairs wrap pair by pair (three lines, one pair each)`, shownLines.length === 3 && shownLines.every((l) => l.length === 1), {
					lines: shownLines.map((l) => l.map((p) => [p.name, p.box])),
					bandWidth: r.bandBox?.width,
				});
			}
			const paceRe = new RegExp(`^At this pace you'll run out (today|tomorrow|on (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)) (morning|afternoon|evening|night), before ${ex.reset_weekday}'s reset\\.$`);
			const warns = r.pairs.filter((p) => p.warn !== null);
			const allWarn = r.pairs[0]?.warn ?? null;
			judge('B', 'the ⚠ on All only, its title the pace sentence (all models 67% runs out before the reset)', warns.length === 1 && allWarn !== null && allWarn.text === '⚠' && paceRe.test(allWarn.title), {
				warns: r.pairs.map((p) => [p.name, p.warn]),
			});
			judge('B', `the ⚠ is ${WARN_TOKEN}`, allWarn !== null && allWarn.color === warnColor, { warn: allWarn?.color, token: warnColor });
			judge('B', 'no pace sentence line and no bar of UsageBarList in the band', !r.paceLine && r.oldBars === 0, { paceLine: r.paceLine, oldBars: r.oldBars });
			judge('B', 'no used / limit / Resets / Now: day words in the band', !/used|limit|Resets|Now: day|At this pace/.test(r.bandText), { band: r.bandText });
			judge('B', 'no five-hour limit and no Estimated total in the band', !/5-hour|Estimated/.test(r.bandText), { band: r.bandText });
			judge(
				'B',
				'the short age (its title Updated … ago) and ↻ (aria-label Refresh) at the right end of the band',
				r.updated !== null &&
					shortAge.test(r.updated.text) &&
					/^Updated .+ ago$/.test(r.updated.title) &&
					r.refresh !== null &&
					r.refresh.text === '↻' &&
					r.refresh.label === 'Refresh' &&
					r.updated.box.right <= r.refresh.box.left + 0.5 &&
					Math.abs(centerY(r.updated.box) - centerY(r.refresh.box)) <= 6 &&
					r.bandBox !== null &&
					r.bandBox.right - r.refresh.box.right <= 24,
				{ updated: r.updated, refresh: r.refresh, band: r.bandBox },
			);
			judge('B', 'the relay note is under the list, not in the band (no relay in this gate)', r.note !== null && !r.note.inBand && r.note.afterList && r.note.text.includes('Per-session cost and context need the status line relay.') && r.note.text.includes('Connect…'), { note: r.note });
			judge('B', 'no SECRET marker on screen', ex.markers.every((m) => !r.bodyText.includes(m)));
		}
		for (const theme of ['light', 'dark'] as const) fact('B', `screenshot, Agents window, data-theme=${theme}`, { file: await shotIn(theme, `req104-agents-${theme}`) });
	});

	// 要件117 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-117.md 契約4・7・AC-117-7): 前は `NN% used` が帯の中に欠けずに入ること。
	// 今は `NN%` と ↻ が欠けずに入り、棒が 48px 以上・組が 2 行に割れない・同じ行の組の幅が等しいこと(3 本の帯で)。
	// 2026-12-20 足した(判定を強めるだけ。契約1): 同じ行の棒の幅が等しく、今の印の x がそろうこと(judgeBandFit → judgeBarsEven)。
	// 2026-12-20 足した(reviewer の差し戻し。判定を強めるだけ): 400px 以上の回(420px)では、2 組が並ぶ行が 1 つはあること(AC-117-7)。
	// 2026-12-20 Issue #1090 で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は棒が 48px 以上、回す幅 420・320・260 で 420px の回に
	// 2 組が並ぶ行を求めた。今は棒が 64px 以上(MIN_TRACK_PX)、回す幅 440・420・320・260 で 440px の回に 2 組が並ぶ行を求める。
	// 3 本の答えでも名前の列は最長の短い名前(Fable)で決まり、2 組が並ぶのに帯がおよそ 410〜417px 要る(Chrome に帯の CSS を写して測った)。
	// 420px では余りが 3.5px しかなく、一覧があふれてスクロールバー(8px)が出ると帯が 412px で並ばないので、前提が成り立つ 440px で求める
	// (帯が 432px でも並ぶ)。420px は折り返しの境目の近くで棒が 64px 以上・組が割れないことを見る回として残す(2 組が並ぶかは求めない)。
	// 2026-12-20 Issue #1090(由谷が 88px を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は棒が 64px 以上、
	// 回す幅 440・420・320・260 で 440px の回に 2 組が並ぶ行を求めた。今は棒が 88px 以上、回す幅 480・440・420・320・260 で、480px の回に
	// 窓が 480px であることと 2 組が並ぶ行を求め(帯に 454.4〜464.5px 要る。スクロールバーで 472px になっても並ぶ)、既定の 440px の回に
	// 3 組が組ごとに折り返す(3 行・1 行に 1 組)ことを求める(B と同じ。前提の ⚠ は B が判定する)。
	it('N: in a narrow window every % word stays whole inside the band', async () => {
		if (!opened || !ex) throw new Error('the Agents window did not open / no fixtures');
		const rect0 = await browser.getWindowRect();
		try {
			for (const width of [ONE_LINE_PX, DEFAULT_PX, 420, 320, 260]) {
				const got = await setInnerWidth(width);
				const r = await readPairs(null, ALL_TOKENS);
				if (width === ONE_LINE_PX || width === DEFAULT_PX) judge('N', `width ${got}: the window is ${width}px wide`, Math.abs(got - width) <= 2, { got });
				const ln = judgeBandFit('N', `width ${got}`, r, 3, width === ONE_LINE_PX);
				if (width === DEFAULT_PX) {
					judge('N', `width ${got}: the three pairs wrap pair by pair (three lines, one pair each)`, ln.length === 3 && ln.every((l) => l.length === 1), {
						lines: ln.map((l) => l.map((p) => [p.name, p.box])),
						bandWidth: r.bandBox?.width,
					});
				}
			}
		} finally {
			await browser.setWindowRect(rect0.x, rect0.y, rect0.width, rect0.height).catch(() => undefined);
			await browser.pause(300);
		}
	});

	// 2026-12-20 足した(判定を強めるだけ。契約1): 400px の 1 行で、All と Fable の棒の幅が等しく、今の印の x がそろうこと
	// (judgeBandFit → judgeBarsEven。300px は 1 行に 1 組なので、行の中の比べる相手がない)。
	// 2026-12-20 足した(reviewer の差し戻し。判定を強めるだけ): 400px で 2 組が並ぶ行があること(shared)と、経過が `now`・`59m`・`23h`
	// のときも 1 行・40px 以下(下の for)。
	// 2026-12-20 足した(reviewer の差し戻し。判定を強めるだけ): 一覧があふれてスクロールバーが出た 400px の窓(帯は 392px)と、帯を 392px に
	// 固定したときも、経過が now・59m・23h のどれでも同じ(oneLineAtAges・holdViewHeight)。
	// 2026-12-20 Issue #1090 で改めた(仕様の変更に合わせる。根拠= Issue #1090。AC-117-7 の「幅 400px で 1 行」→「幅 440px で 1 行・400px では
	// 組ごとに折り返す」): 前は 400px の窓で 1 行(高さ 40px 以下・2 組と経過と ↻ が 1 行・経過 now・59m・23h・一覧があふれたスクロールバーの
	// 状態・帯を 392px に固定した状態)、300px で棒が 48px 以上・組ごとに折り返す。今は同じ 1 行の判定を 440px の窓(既定の幅)で行い、
	// スクロールバーの状態と帯を 432px(440 − 8)に固定した状態も同じ。400px の窓では組ごとに折り返す(2 行・1 行に 1 組。経過を
	// いちばん狭い 1h・1d・1m に書き換えても)判定を足した。300px の判定は棒が 64px 以上(MIN_TRACK_PX)で、ほかは同じ。
	// 幅の見積もり(Chrome に帯の CSS を写して測った): 2 組と経過と ↻ の 1 行に要る帯の幅は 64px で now 414.3・59m 416.5・23h 413.4・
	// 12d 413.7・1h 406.4px(48px のときは now 382.3・59m 384.5)。432px に対して余り 15.5px、400px に対して足りない分 6.4px 以上。
	// 2026-12-20 Issue #1090(由谷が 88px を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1090)。AC-117-7 の「幅 440px で 1 行・
	// 400px では組ごとに折り返す」→「幅 480px の窓で 1 行(スクロールバーで帯が 472px になっても)・既定の 440px と 400px の窓では組ごとに
	// 折り返す」): 前は 440px の窓で 1 行の判定一式(高さ 40px 以下・2 組と経過と ↻ が 1 行・経過 now・59m・23h・一覧があふれたスクロール
	// バーの状態・帯を 432px に固定した状態)、400px で組ごとに折り返す(経過 1h・1d・1m も・⚠ と経過の前提)、300px で棒 64px 以上。
	// 今は 1 行の判定一式を 480px の窓で(帯を固定する幅は 472px = 480 − 8)、折り返しの判定一式を 440px と 400px の窓で、300px は棒 88px 以上。
	// 幅の見積もり(Chrome に帯の CSS を写して測った): 棒 88px で 1 行に要る帯の幅は 1h 454.4・1d 454.7・1m/3m 457.5・23h 461.4・12d 461.7・
	// now 462.3・59m 464.5px。472px に対して余り 7.5px、440px に対して足りない分 14.4px 以上(⚠ が無いと 428.0〜438.1px で 440px でも 1 行)。
	it('H: 要件117 AC-117-7 — two bars: one line at most 40px high at 480px; at 440px and 400px wrapped pair by pair; at 300px every bar 88px or more, wrapped pair by pair', async () => {
		if (!opened || !ex) throw new Error('the Agents window did not open / no fixtures');
		const rect0 = await browser.getWindowRect();
		const two = await answerWith('cost-two.json', 2);
		judge('H', 'the fake answers two limits; ↻ brings the band of two pairs', two);
		try {
			if (!two) return;
			let r = await readPairs(null, ALL_TOKENS);
			judge('H', 'the two pairs: All and Fable', JSON.stringify(r.pairs.map((p) => p.fullName)) === JSON.stringify(ex.two_bars), { pairs: r.pairs.map((p) => [p.fullName, p.name]) });
			// 2026-12-20 Issue #1090 で足した(判定を強めるだけ。根拠= Issue #1090・/verify の気づき): 400px で組ごとに折り返すのは、All の ⚠ と
			// 経過が出ているときだけ成り立つ(⚠ が無いと 1 行に要る帯の幅は 380.3〜390.1px で、400px でも 1 行)。その前提として、2 本の答え
			// (cost-two.json。All 67% は週の途中で使い切る見込み)の帯で、⚠ が All の組だけにあり(title に見込みの一文)、経過が出ていること。
			judgeWarnAndAge('H: the two pairs', r);

			const gotOne = await setInnerWidth(ONE_LINE_PX);
			r = await readPairs(null, ALL_TOKENS);
			const linesOne = judgeBandFit('H', `width ${gotOne}`, r, 2, true);
			judge('H', `width ${gotOne}: the window is ${ONE_LINE_PX}px wide`, Math.abs(gotOne - ONE_LINE_PX) <= 2, { got: gotOne });
			judge('H', `width ${gotOne}: the band is at most 40px high`, r.bandBox !== null && r.bandBox.height <= 40, { height: r.bandBox?.height });
			const line = linesOne[0] ?? [];
			judge('H', `width ${gotOne}: both pairs, the age and ↻ on one line`, linesOne.length === 1 && line.length === 2 && r.refresh !== null && Math.abs(centerY(r.refresh.box) - centerY(line[0]!.box)) <= 6 && (r.updated === null || Math.abs(centerY(r.updated.box) - centerY(line[0]!.box)) <= 6), {
				lines: linesOne.map((l) => l.map((p) => [p.name, p.box])),
				refresh: r.refresh?.box,
				updated: r.updated?.box,
			});
			fact('H', `screenshot, Agents window, two bars, width ${gotOne}`, { file: await shot(`req117-band-${ONE_LINE_PX}`) });

			// 2026-12-20 足した(reviewer の差し戻し。判定を強めるだけ。根拠= AC-117-7・契約7・8): 経過の文字がいちばん幅を取るとき
			// (`now`・`59m`・`23h` の 3 文字)でも、400px で帯が 1 行・40px 以下、2 組と経過と ↻ が 1 行、経過と ↻ が欠けずに帯の中。
			// (Issue #1090 で 400px → 440px → 480px〔由谷が 88px を選んだ〕。上の見出しのコメント)
			// 窓の時計は動かせないので、測るあいだだけ経過の要素(usage-limits-updated)の文字を書き換えて測る(readPairs の ageAs。
			// 同じ browser.execute の中で書き換え・測り・元に戻すので Svelte は描き直さない)。測るのは書き換えた文字の幅での帯。
			// 2026-12-20 整理(期待を変えない): 経過を書き換えて測る判定を oneLineAtAges にまとめた(判定の項目と条件は前と同じ)。
			const oneLineAtAges = async (where: string): Promise<void> => {
				for (const age of ['now', '59m', '23h']) {
					const w = `${where}, the age written as ${age}`;
					const ra = await readPairs(null, ALL_TOKENS, age);
					judge('H', `${w}: the age reads ${age} while measured`, ra.ageSet === age && ra.updated !== null && ra.updated.text === age, { ageSet: ra.ageSet, updated: ra.updated });
					judgeAgeBack(`${w}`, ra);
					const la = judgeBandFit('H', w, ra, 2, true);
					judge('H', `${w}: the band is at most 40px high`, ra.bandBox !== null && ra.bandBox.height <= 40, { height: ra.bandBox?.height, bandWidth: ra.bandBox?.width });
					const l0 = la[0] ?? [];
					const mid = l0[0] ? centerY(l0[0].box) : Number.NaN;
					judge(
						'H',
						`${w}: both pairs, the age and ↻ on one line`,
						la.length === 1 && l0.length === 2 && ra.refresh !== null && ra.updated !== null && Math.abs(centerY(ra.refresh.box) - mid) <= 6 && Math.abs(centerY(ra.updated.box) - mid) <= 6,
						{ lines: la.map((l) => l.map((p) => [p.name, p.box])), refresh: ra.refresh?.box, updated: ra.updated?.box },
					);
					judge(
						'H',
						`${w}: the age is whole inside the band, left of ↻`,
						ra.updated !== null && ra.bandBox !== null && ra.refresh !== null && ra.updated.box.width > 0 && inside(ra.updated.box, ra.bandBox) && ra.updated.box.right <= ra.refresh.box.left + 0.5,
						{ updated: ra.updated?.box, refresh: ra.refresh?.box, band: ra.bandBox },
					);
					fact('H', `${w}: the band's width`, { bandWidth: ra.bandBox?.width, bandHeight: ra.bandBox?.height });
				}
			};
			await oneLineAtAges(`width ${gotOne}`);

			// 2026-12-20 足した(reviewer の差し戻し。判定を強めるだけ。根拠= AC-117-7 は一覧の長さを問わない・契約7・8): 一覧があふれて
			// 窓にスクロールバー(app.css ::-webkit-scrollbar の 8px)が出ると、帯は窓より狭く(400px の窓で 392px。Issue #1090 からは 440px の窓で
			// 432px、由谷が 88px を選んでからは 480px の窓で 472px)なる。その状態でも
			// 経過が now・59m・23h のどれでも、帯が 1 行・40px 以下、2 組と経過と ↻ が 1 行、経過が欠けずに帯の中であること。
			// (1) 本物のスクロールバー: 一覧(.agents-window-view が動く要素)の高さを低く保ってあふれさせる(窓の高さは 240px より下げられず、
			//     ゲートのセッションの数では確実にあふれないため。holdViewHeight)。スクロールバーの幅と帯の幅(実測)は fact に残す。
			// (2) 帯を 392px(= 400 − スクロールバーの 8px。Issue #1090 からは 432px = 440 − 8、88px からは 472px = 480 − 8)に固定: スクロールバーが重ね表示(幅 0)の環境でも、出たときと同じ幅で必ず測る
			//     ため(holdViewWidth。あふれは要らない)。帯の幅は判定と fact に残す。
			const scroll = await holdViewHeight(true);
			await browser.pause(300);
			try {
				judge('H', `width ${gotOne}: the list overflows the view (held at ${scroll.heldAt ?? '—'}px high), so the view can scroll`, scroll.overflows && scroll.heldAt !== null, { scroll });
				fact('H', `width ${gotOne}, the list overflowing: the scrollbar and the band's width (measured)`, { scrollbar: scroll.scrollbar, viewWidth: scroll.viewWidth, bandWidth: scroll.bandWidth, heldAt: scroll.heldAt });
				if (scroll.overflows) {
					await oneLineAtAges(`width ${gotOne}, the list overflowing (scrollbar ${scroll.scrollbar}px, band ${Math.round(scroll.bandWidth * 10) / 10}px)`);
					fact('H', `screenshot, Agents window, two bars, width ${gotOne}, the list overflowing`, { file: await shot(`req117-band-${ONE_LINE_PX}-scroll`) });
				}
			} finally {
				await holdViewHeight(false).catch(() => undefined);
				await browser.pause(300);
			}
			const SCROLLBAR_PX = 8;
			const bandHeld = await holdViewWidth(gotOne - SCROLLBAR_PX);
			await browser.pause(300);
			try {
				judge('H', `the band is ${gotOne - SCROLLBAR_PX}px wide (the view held at the window less the 8px scrollbar)`, Math.abs(bandHeld - (gotOne - SCROLLBAR_PX)) <= 2, { band: bandHeld, window: gotOne });
				fact('H', `the band held at ${gotOne - SCROLLBAR_PX}px: the band's width (measured)`, { bandWidth: bandHeld });
				await oneLineAtAges(`band held at ${gotOne - SCROLLBAR_PX}px (the window ${gotOne}px less the scrollbar)`);
			} finally {
				await holdViewWidth(null).catch(() => 0);
				await browser.pause(300);
			}

			// 2026-12-20 Issue #1090 で足した(仕様の変更に合わせる。根拠= Issue #1090「400px では組ごとに折り返す」): 400px の窓では、
			// 2 組が組ごとに折り返す(2 行・1 行に 1 組)。棒が 64px 以上・% と ↻ が欠けない・組が割れない(judgeBandFit)。経過の文字が
			// いちばん狭いとき(`1h`・`1d`・`1m`。帯に要る幅がいちばん小さい)でも折り返すこと(readPairs の ageAs。測るあいだだけ書き換える)。
			// スクロールバーが出ると帯はもっと狭くなるだけなので、ここでは一覧をあふれさせない(いちばん広い帯で見る)。
			// 2026-12-20 Issue #1090(由谷が 88px を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は 400px の窓だけ。
			// 今は既定の 440px と 400px の窓の両方で、同じ折り返しの判定一式(⚠ と経過の前提・経過 1h・1d・1m・棒 88px 以上)を行う。
			const wrapsAt = async (where: string, age: string | null): Promise<void> => {
				const rw = await readPairs(null, ALL_TOKENS, age);
				if (age !== null) {
					judge('H', `${where}: the age reads ${age} while measured`, rw.ageSet === age && rw.updated !== null && rw.updated.text === age, { ageSet: rw.ageSet, updated: rw.updated });
					judgeAgeBack(where, rw);
				}
				// Issue #1090(/verify の気づき。判定を強めるだけ): 折り返しの前提= All の ⚠ と経過が、測った帯に出ていること。
				judgeWarnAndAge(where, rw);
				const lw = judgeBandFit('H', where, rw, 2);
				judge('H', `${where}: the pairs wrap pair by pair (two lines, one pair each)`, lw.length === 2 && lw.every((l) => l.length === 1), {
					lines: lw.map((l) => l.map((p) => [p.name, p.box])),
					bandWidth: rw.bandBox?.width,
				});
				fact('H', `${where}: the band's width and height`, { bandWidth: rw.bandBox?.width, bandHeight: rw.bandBox?.height });
			};
			for (const width of WRAP_PXS) {
				const gotWrap = await setInnerWidth(width);
				judge('H', `width ${gotWrap}: the window is ${width}px wide`, Math.abs(gotWrap - width) <= 2, { got: gotWrap });
				await wrapsAt(`width ${gotWrap}`, null);
				fact('H', `screenshot, Agents window, two bars, width ${gotWrap}`, { file: await shot(`req117-band-${width}`) });
				for (const age of ['1h', '1d', '1m']) await wrapsAt(`width ${gotWrap}, the age written as ${age}`, age);
			}

			// 2026-12-20 Issue #1090 で改めた(判定を強める。根拠= Issue #1090・/code-review の指摘。「測り終えたら経過を戻す」の期待は同じ): 前は、測り終えたあとの経過の文字が
			// 書き換えに使った文字(59m・23h・1h・1d・1m)のどれでもないことで「戻した」を見ていた。本物の経過が時計で 1m・1h・1d になると、
			// 正しく戻っていても赤になる。今は (1) 書き換えるたびに、同じ browser.execute の中で戻した直後の文字が書き換える前と同じで、
			// 経過の要素が Svelte の文字の節を 1 つだけ持つこと(judgeAgeBack。上の oneLineAtAges と wrapsAt)、(2) 測り終えたあと、経過の文字が
			// その title(`Updated N s|min|h|d ago`。同じ時刻・同じ /cost から Svelte が書く)と合うこと。時計が進んでも誤って赤にならず、
			// 戻し忘れ・書き換えた文字の残りは赤になる(書き換えた文字が残れば title と合わない。偶然合うなら、それは本物の値と同じ)。
			const after = await browser.execute(() => {
				const el = document.querySelector('[data-testid="usage-limits-updated"]');
				return { text: (el?.textContent ?? '').trim(), title: el?.getAttribute('title') ?? '', nodes: el ? el.childNodes.length : 0 };
			});
			const fromTitle = /^Updated (\d+) (s|min|h|d) ago( · failed)?$/.exec(after.title);
			const wantAge = fromTitle ? (fromTitle[2] === 's' ? 'now' : `${fromTitle[1]}${fromTitle[2] === 'min' ? 'm' : fromTitle[2]}`) : null;
			judge('H', 'the age is put back after the measuring (its text is the one its title says, as Svelte draws it)', shortAge.test(after.text) && wantAge !== null && after.text === wantAge && after.nodes === 1, { after, want: wantAge });

			// The window does not go below 320px (src-tauri/src/agents/window.rs MIN_WIDTH): hold the view at 300px.
			const got320 = await setInnerWidth(320);
			const bandAt300 = await holdViewWidth(300);
			await browser.pause(300);
			r = await readPairs(null, ALL_TOKENS);
			judge('H', 'the band is 300px wide (the view held at 300px in a 320px window)', Math.abs(bandAt300 - 300) <= 2 && r.bandBox !== null && Math.abs(r.bandBox.width - 300) <= 2, { band: r.bandBox, window: got320 });
			const lines300 = judgeBandFit('H', 'width 300', r, 2);
			judge('H', 'width 300: the pairs wrap pair by pair (two lines, one pair each)', lines300.length === 2 && lines300.every((l) => l.length === 1), { lines: lines300.map((l) => l.map((p) => [p.name, p.box])) });
			fact('H', 'width 300: the band height', { height: r.bandBox?.height });
			fact('H', 'screenshot, Agents window, two bars, width 300', { file: await shot('req117-band-300') });
		} finally {
			await holdViewWidth(null).catch(() => 0);
			await browser.setWindowRect(rect0.x, rect0.y, rect0.width, rect0.height).catch(() => undefined);
			await browser.pause(300);
			const back = await answerWith('cost-three.json', 3).catch(() => false);
			judge('H', 'the three limits again (↻)', back);
			await waitInPage(() => !(document.querySelector('[data-testid="usage-refresh"]') as HTMLButtonElement | null)?.disabled, 30_000);
		}
	});

	// 要件117 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-117.md 契約8・AC-117-5・6): 前は `Refresh` の文字のボタン。今は ↻(aria-label Refresh)。
	it('R: Refresh runs /cost once more', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		const before = costRuns();
		const button = await browser.execute(() => {
			const el = document.querySelector('[data-testid="usage-band"] [data-testid="usage-refresh"]') as HTMLButtonElement | null;
			return el ? { tag: el.tagName, text: (el.textContent ?? '').trim(), label: el.getAttribute('aria-label') } : null;
		});
		judge('R', 'the refresh button of the band is ↻ with aria-label Refresh', button !== null && button.tag === 'BUTTON' && button.text === '↻' && button.label === 'Refresh', { button });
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
