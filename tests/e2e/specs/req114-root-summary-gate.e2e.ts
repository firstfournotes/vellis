import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { invokeFromPage, report, shot, waitForAppMounted } from '../gate-helpers';

/**
 * 要件114 (Agents の窓で root の組を畳んだとき、root の見出しの横に、組の中のセッションをまとめた状態を出す) — checked on the
 * live Agents window of a webdriver build on a real screen (the jsdom tests are
 * `src/components/agents/AgentsWindowView.req114.wiring.test.ts` and
 * `src/lib/agents/root-summary.req114.acceptance.test.ts`).
 *
 * The contract (docs/requirements/req-114.md): a folded root heading shows, next to its counts, the one state decided
 * from the group's rows — a waiting row first (the first waiting row in the group's order), then Working, then Error,
 * then Done, then Idle; nothing when every row is Unknown —, as the row's symbol and words in the row's colour. An
 * open heading shows none. The counts `(n · k waiting)` stay. It is decided again at every refresh of the list and
 * right after a fold / an open. When the heading is too narrow the count gives way before the root name, and the
 * summary stays whole.
 *
 * The app, its throwaway home and the fake `claude` are those of `run-gate-spec.sh req94s2b main`
 * (req94s2b-fixtures.sh); req114-fixtures.sh then replaces the fake's list with 23 sessions in 9 root groups, one per
 * combination of states (see that script), and writes what each folded heading must show before and after this spec
 * copies local-after.json over local.json (two sessions turn from busy to idle = Done). Nothing of the user's is
 * touched: no real Claude Code or Codex session, no network, no ~/.config/vellis, no ~/.ssh, no tmux server (the home,
 * the PATH and the `claude` are the run's own). No real input: the headings are pressed by a click in the page (one
 * webdriver click on the summary itself), the window is resized through webdriver.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req114-report.jsonl`; `pass` true / false, a
 * line without `pass` is a fact):
 *   - G0  the Agents window opens
 *   - P   the 9 groups are listed with their headings and rows; every root open: no `agents-root-status` anywhere
 *         (AC-114-2). The rows' colours are read (as shown, light, dark) to compare the summaries with
 *   - F   each heading is pressed: 150 ms later (no new list in between) the root is folded, its heading reads the
 *         same name and counts (AC-114-4) and the summary is there — the symbol and words of the expected state, no
 *         detail, inside the heading button right after the title — or, for the group of Unknown rows, not there
 *         (AC-114-1). Every root folded: 8 summaries, no row in the window. The colour of every text piece of a
 *         summary is the state's token and the colour the row of that state had (AC-114-3), as shown / light / dark
 *   - U   local-after.json is copied over local.json: without opening anything, `r114-error-done` turns from Working
 *         to Error and `r114-done-idle` from Working to Done within 30 s; the other summaries and every heading's
 *         counts stay (AC-114-5). Colours again, as shown / light / dark
 *   - O   each heading is pressed again: 150 ms later the root is open, its summary gone (AC-114-2), its rows the
 *         ones the summary was decided from (Error next to Done, Done next to Idle and Unknown, …); the summary's
 *         colour was the colour of the representative row (light / dark); pressed once more it is folded and the
 *         summary is back. A webdriver click on a summary opens its root (the summary is part of the band)
 *   - W   the window is taken from wide to its narrowest in steps of 20 px: at every width every folded heading
 *         shows its whole summary on one line inside the band (not narrower than at the widest, not past the band's
 *         content edge, nothing drawn over it, no sideways scroll); on the heading with the long root name the count
 *         is squeezed before the name is (at some width the count is squeezed while the name is whole; at no width
 *         is the name squeezed while the count still has room). The window's size is put back
 *   - screenshots of the folded window in light and dark (before and after the copy) and at the narrowest width
 *   - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Build and run (no screen lock; the terminal needs no Accessibility permission unless the AX press of
 * Window ▸ Agents is wanted — without it the gate notes it and uses the command):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate114
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate114 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req114
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`.) Runs only under that script (VELLIS_GATE_DEVICE=1);
 * self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const FX_HOME = process.env.VELLIS_GATE_REQ94S2B_HOME ?? '';
const REPORT = 'req114-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';

const AGENTS_LABEL = 'agents';
/** How long after a press the window is read: far less than the 2 s between two lists. */
const AFTER_PRESS_MS = 150;

/** 契約3: the token of each state (the expected values of Issue #986; not read from the implementation). */
type TokenName = 'warning' | 'success' | 'accent' | 'danger' | 'secondary';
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
interface StateOf extends Display {
	kind: string;
}
interface ExpectRow {
	name: string;
	before: StateOf;
	after: StateOf;
}
/** What a folded heading shows: a state, the first waiting row in the group's order, or nothing. */
type SummaryExpect = StateOf | 'first_waiting' | null;
interface ExpectGroup {
	name: string;
	path: string | null;
	title: string;
	before: SummaryExpect;
	after: SummaryExpect;
	rows: ExpectRow[];
}
interface Expect {
	local: string;
	local_after: string;
	flip: string[];
	long: string;
	groups: ExpectGroup[];
}
type Phase = 'before' | 'after';

function readExpect(): Expect {
	return JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req94s2b', 'req114-expect.json'), 'utf8')) as Expect;
}
/** The home the fixtures were written in, as req94s2b-fixtures.sh resolved it (the root paths start with it). */
function fixturesHome(): string {
	try {
		return (JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req94s2b', 'expect.json'), 'utf8')) as { home: string }).home;
	} catch {
		return FX_HOME;
	}
}
const tilde = (p: string, home: string): string => (p === home ? '~' : p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);

/** Turn the two `…-flip` sessions from busy to idle (atomically: a copy, then a rename over local.json). */
function copyAfter(ex: Expect): void {
	const tmp = `${ex.local}.req114-tmp`;
	fs.copyFileSync(ex.local_after, tmp);
	fs.renameSync(tmp, ex.local);
}

const headOf = (d: Display): string => `${d.symbol} ${d.label}`;
const fullOf = (d: Display): string => `${headOf(d)}${d.detail ? ` · ${d.detail}` : ''}`;

// --- AX: Window ▸ Agents (as in issue986-status-color-gate.e2e.ts) ---------------------------------------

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

// --- reading the window in the page ----------------------------------------------------------------

interface Box {
	left: number;
	right: number;
	top: number;
	bottom: number;
	width: number;
	height: number;
}
interface Piece {
	text: string;
	color: string;
	el: string;
}
/** The root name or the count inside the title: its box, the width its text needs, and how it treats what does not fit. */
interface PartFacts {
	text: string;
	box: Box;
	textWidth: number;
	overflowX: string;
}
interface SummaryFacts {
	text: string;
	pieces: Piece[];
	box: Box;
	/** The width the text needs (one line). */
	textWidth: number;
	/** The number of lines the text is drawn on. */
	lines: number;
	inHeading: boolean;
	afterTitle: boolean;
	inTitle: boolean;
}
interface RowFacts {
	name: string | null;
	status: string | null;
	/** The colour of the first text piece of the status (the symbol and words). */
	headColor: string | null;
}
interface RootFacts {
	/** The name parsed out of the title (`name (n)` / `name (n · k waiting)`); the title itself when it has another shape. */
	name: string | null;
	title: string | null;
	hover: string | null;
	expanded: string | null;
	hasList: boolean;
	/** How many `agents-root-status` elements the card holds. */
	summaries: number;
	summary: SummaryFacts | null;
	rows: RowFacts[];
	heading: Box | null;
	/** The band's content edges (inside its border and padding). */
	content: { left: number; right: number } | null;
	card: Box | null;
	/** The title (the root name and the count) and how it treats what does not fit. */
	titleBox: Box | null;
	titleOverflowX: string | null;
	namePart: PartFacts | null;
	countPart: PartFacts | null;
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
	innerWidth: number;
	view: { clientWidth: number; scrollWidth: number } | null;
	summariesInWindow: number;
	rowsInWindow: number;
	/** The press asked for found its heading (null when no press was asked). */
	pressed: boolean | null;
	roots: RootFacts[];
}

/**
 * Read every root card of the window. `pressName`: when not null, first click the heading of that root (in the page)
 * and read `waitMs` later, in the same page script. `theme`: `<html data-theme>` for the reading (put back after).
 */
async function readWindow(theme: 'light' | 'dark' | null = null, pressName: string | null = null, waitMs = 0): Promise<Reading> {
	return browser.executeAsync(
		(themeArg: string | null, pressArg: string | null, waitArg: number, done: (r: Reading) => void) => {
			const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
			const label = (e: Element) => `${e.tagName.toLowerCase()}${Array.from(e.classList).filter((c) => !c.startsWith('svelte-')).map((c) => `.${c}`).join('')}`;
			const boxOf = (r: DOMRect): Box => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height });
			const nameOfTitle = (title: string) => /^(.*) \(\d+(?: · \d+ waiting)?\)$/.exec(title)?.[1] ?? title;
			const titleTextOf = (card: Element) => collapse(card.querySelector('[data-testid="agents-root-title"]')?.textContent);
			const cards = () => Array.from(document.querySelectorAll('[data-testid="agents-root"]'));
			const textNodes = (el: Element): Text[] => {
				const out: Text[] = [];
				const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
				for (let n = walker.nextNode(); n; n = walker.nextNode()) if (collapse(n.textContent) !== '') out.push(n as Text);
				return out;
			};
			const contentWidth = (el: Element) => {
				const range = document.createRange();
				range.selectNodeContents(el);
				return range.getBoundingClientRect().width;
			};
			const part = (el: Element | null): PartFacts | null =>
				el ? { text: collapse(el.textContent), box: boxOf(el.getBoundingClientRect()), textWidth: contentWidth(el), overflowX: getComputedStyle(el).overflowX } : null;

			const read = (pressed: boolean | null): Reading => {
				const html = document.documentElement;
				const before = html.getAttribute('data-theme');
				if (themeArg) html.setAttribute('data-theme', themeArg);
				try {
					const view = document.querySelector('[data-testid="agents-window-view"]');
					const probe = document.createElement('span');
					probe.textContent = 'probe';
					(view ?? document.body).appendChild(probe);
					const undefinedNames: string[] = [];
					const FALLBACK = 'rgb(1, 2, 3)';
					const tokenColor = (name: string) => {
						probe.style.setProperty('color', `var(${name}, ${FALLBACK})`);
						const v = getComputedStyle(probe).color;
						probe.style.removeProperty('color');
						if (v === FALLBACK) undefinedNames.push(name);
						return v;
					};
					const tok: Tokens = {
						warning: tokenColor('--color-warning-text'),
						success: tokenColor('--color-success-text'),
						accent: tokenColor('--color-accent-text'),
						danger: tokenColor('--color-danger-text'),
						secondary: tokenColor('--color-text-secondary'),
						undefinedNames,
					};
					probe.remove();
					const roots = cards().map((card): RootFacts => {
						const heading = card.querySelector('[data-testid="agents-root-heading"]');
						const title = card.querySelector('[data-testid="agents-root-title"]');
						const titleText = title ? collapse(title.textContent) : null;
						const statuses = Array.from(card.querySelectorAll('[data-testid="agents-root-status"]'));
						const status = statuses[0] ?? null;
						let summary: SummaryFacts | null = null;
						if (status) {
							const range = document.createRange();
							range.selectNodeContents(status);
							const tops = new Set(
								Array.from(range.getClientRects())
									.filter((r) => r.width > 0)
									.map((r) => Math.round(r.top)),
							);
							summary = {
								text: collapse(status.textContent),
								pieces: textNodes(status).map((n) => ({ text: collapse(n.textContent), color: getComputedStyle(n.parentElement!).color, el: label(n.parentElement!) })),
								box: boxOf(status.getBoundingClientRect()),
								textWidth: range.getBoundingClientRect().width,
								lines: tops.size,
								inHeading: heading !== null && heading.contains(status),
								afterTitle: title !== null && title.nextElementSibling === status,
								inTitle: title !== null && title.contains(status),
							};
						}
						let nameEl: Element | null = null;
						let countEl: Element | null = null;
						if (title) {
							const nodes = textNodes(title);
							nameEl = nodes[0]?.parentElement ?? null;
							countEl = nodes.find((n) => collapse(n.textContent).startsWith('('))?.parentElement ?? null;
							if (nameEl === countEl || nameEl === title || countEl === title) {
								nameEl = null;
								countEl = null;
							}
						}
						let content: RootFacts['content'] = null;
						if (heading) {
							const r = heading.getBoundingClientRect();
							const cs = getComputedStyle(heading);
							content = {
								left: r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft),
								right: r.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight),
							};
						}
						return {
							name: titleText === null ? null : nameOfTitle(titleText),
							title: titleText,
							hover: heading?.getAttribute('title') ?? null,
							expanded: heading?.getAttribute('aria-expanded') ?? null,
							hasList: card.querySelector('ul.agents-rows') !== null,
							summaries: statuses.length,
							summary,
							rows: Array.from(card.querySelectorAll('[data-testid^="agent-row-"]')).map((li) => {
								const st = li.querySelector('[data-testid^="agent-status-"]');
								const first = st ? textNodes(st)[0] : undefined;
								return {
									name: st ? collapse(li.querySelector('[data-testid^="agent-name-"]')?.textContent) : null,
									status: st ? collapse(st.textContent) : null,
									headColor: first?.parentElement ? getComputedStyle(first.parentElement).color : null,
								};
							}),
							heading: heading ? boxOf(heading.getBoundingClientRect()) : null,
							content,
							card: boxOf(card.getBoundingClientRect()),
							titleBox: title ? boxOf(title.getBoundingClientRect()) : null,
							titleOverflowX: title ? getComputedStyle(title).overflowX : null,
							namePart: part(nameEl),
							countPart: part(countEl),
						};
					});
					return {
						theme: html.getAttribute('data-theme'),
						tok,
						innerWidth: window.innerWidth,
						view: view ? { clientWidth: view.clientWidth, scrollWidth: view.scrollWidth } : null,
						summariesInWindow: document.querySelectorAll('[data-testid="agents-root-status"]').length,
						rowsInWindow: document.querySelectorAll('[data-testid^="agent-row-"]').length,
						pressed,
						roots,
					};
				} finally {
					if (themeArg) {
						if (before === null) html.removeAttribute('data-theme');
						else html.setAttribute('data-theme', before);
					}
				}
			};

			if (pressArg === null) {
				done(read(null));
				return;
			}
			const card = cards().find((c) => nameOfTitle(titleTextOf(c)) === pressArg);
			const heading = card?.querySelector('[data-testid="agents-root-heading"]') as HTMLElement | null | undefined;
			if (!heading) {
				done(read(false));
				return;
			}
			heading.click();
			setTimeout(() => done(read(true)), waitArg);
		},
		theme,
		pressName,
		waitMs,
	) as Promise<Reading>;
}

const rootOf = (r: Reading, name: string): RootFacts | undefined => r.roots.find((x) => x.name === name);

/** Poll the window until `ok` holds (or the time is up); the last reading either way. */
async function waitForReading(ok: (r: Reading) => boolean, timeout: number): Promise<{ met: boolean; reading: Reading }> {
	const start = Date.now();
	let reading = await readWindow();
	while (!ok(reading)) {
		if (Date.now() - start > timeout) return { met: false, reading };
		await browser.pause(500);
		reading = await readWindow();
	}
	return { met: true, reading };
}

// --- what the gate keeps between its steps -----------------------------------------------------------

type ThemeKey = 'shown' | 'light' | 'dark';
const THEMES: [ThemeKey, 'light' | 'dark' | null][] = [
	['shown', null],
	['light', 'light'],
	['dark', 'dark'],
];

/** The rows of each group as last seen open (the group's order), by group name. */
const openRows = new Map<string, RowFacts[]>();
/** The colour a row's symbol and words had, by theme and by `symbol label`. */
const rowColors: Record<ThemeKey, Map<string, string>> = { shown: new Map(), light: new Map(), dark: new Map() };
/** The colours of a group's folded summary after the copy, by theme and group name. */
const summaryColors: Record<ThemeKey, Map<string, string[]>> = { shown: new Map(), light: new Map(), dark: new Map() };

function keepRowColors(key: ThemeKey, r: Reading, groups: ExpectGroup[], phase: Phase): void {
	for (const g of groups) {
		const root = rootOf(r, g.name);
		for (const row of root?.rows ?? []) {
			const want = g.rows.find((x) => x.name === row.name)?.[phase];
			if (want && row.headColor && (row.status ?? '').startsWith(headOf(want))) rowColors[key].set(headOf(want), row.headColor);
		}
	}
}

/** The state a folded heading must show (null = nothing; undefined = it could not be worked out). */
function wantSummary(g: ExpectGroup, phase: Phase): StateOf | null | undefined {
	const want = g[phase];
	if (want === null) return null;
	if (want !== 'first_waiting') return want;
	// 契約2-1: the first waiting row in the group's order = the first row of the open group (waiting rows come first)
	const first = openRows.get(g.name)?.[0];
	return g.rows.find((x) => x.name === first?.name)?.[phase];
}

function judgeTokens(gate: string, where: string, r: Reading): void {
	const t = r.tok;
	judge(gate, `${where}: the 5 status tokens are defined and differ (warning, success, accent, danger, secondary)`, t.undefinedNames.length === 0 && new Set([t.warning, t.success, t.accent, t.danger, t.secondary]).size === 5, { tok: t });
}

/** Every folded group: the summary's text (or its absence), and its colour = the state's token = the row's colour. */
function judgeSummaries(gate: string, where: string, key: ThemeKey, r: Reading, groups: ExpectGroup[], phase: Phase): void {
	for (const g of groups) {
		const root = rootOf(r, g.name);
		const want = wantSummary(g, phase);
		if (!root || want === undefined) {
			judge(gate, `${where}: ${g.name} is listed and its expected state is known`, false, { root, want });
			continue;
		}
		if (want === null) {
			judge(gate, `${where}: ${g.name} (every row Unknown) is folded and shows no summary`, root.expanded === 'false' && root.summaries === 0, { root });
			continue;
		}
		const s = root.summary;
		judge(gate, `${where}: ${g.name} is folded and shows one summary reading "${headOf(want)}" (no detail)`, root.expanded === 'false' && root.summaries === 1 && s?.text === headOf(want), { text: s?.text ?? null, summaries: root.summaries, expanded: root.expanded });
		if (!s) continue;
		const token = TOKEN_OF[want.kind] ?? 'secondary';
		judge(gate, `${where}: ${g.name} [${want.kind}]: every text piece of the summary is ${TOKEN_VAR[token]} (${r.tok[token]})`, s.pieces.length > 0 && s.pieces.every((p) => p.color === r.tok[token]), { pieces: s.pieces });
		const rowColor = rowColors[key].get(headOf(want));
		if (rowColor !== undefined) {
			judge(gate, `${where}: ${g.name} [${want.kind}]: the summary has the colour the row "${headOf(want)}" had (${rowColor})`, s.pieces.length > 0 && s.pieces.every((p) => p.color === rowColor), { pieces: s.pieces, rowColor });
		}
	}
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

// --- the width of the window -----------------------------------------------------------------------

const innerWidth = (): Promise<number> => browser.execute(() => window.innerWidth);

/** Ask for an inner width (CSS px) through webdriver and return the one the window took. */
async function setInnerWidth(target: number): Promise<number> {
	const rect = await browser.getWindowRect();
	const inner = await innerWidth();
	// The rect's unit (CSS px or device px) is whatever maps rect.width to innerWidth: a macOS window has no side frame.
	const scale = inner > 0 ? rect.width / inner : 1;
	await browser.setWindowRect(null, null, Math.round(target * scale), rect.height);
	const deadline = Date.now() + 2_000;
	let now = await innerWidth();
	while (Math.abs(now - target) > 2 && Date.now() < deadline) {
		await browser.pause(100);
		now = await innerWidth();
	}
	await browser.pause(150); // the layout settles
	return innerWidth();
}

interface Step {
	asked: number;
	inner: number;
	reading: Reading;
}

const EPS = 0.5;
const cutsOverflow = (v: string | null | undefined) => v === 'hidden' || v === 'clip';

/** Why a folded heading does not show its whole summary inside the band at this width (empty = it does). */
function summaryProblems(root: RootFacts, r: Reading, base: RootFacts | undefined): string[] {
	const out: string[] = [];
	const s = root.summary;
	if (!s || !root.heading || !root.content || !root.card) return ['no summary / heading / card to measure'];
	if (s.lines !== 1) out.push(`the summary is drawn on ${s.lines} lines`);
	if (s.box.width < s.textWidth - 1) out.push(`the summary's box (${s.box.width}) is narrower than its text (${s.textWidth})`);
	if (base?.summary && s.box.width < base.summary.box.width - 1) out.push(`the summary (${s.box.width}) is narrower than at the widest (${base.summary.box.width})`);
	if (s.box.left < root.content.left - EPS || s.box.right > root.content.right + EPS) out.push(`the summary (${s.box.left}–${s.box.right}) is outside the band's content (${root.content.left}–${root.content.right})`);
	if (root.heading.right > root.card.right + EPS) out.push(`the band (right ${root.heading.right}) is wider than its card (right ${root.card.right})`);
	if (root.card.right > r.innerWidth + EPS || root.card.left < -EPS) out.push(`the card (${root.card.left}–${root.card.right}) is outside the window (0–${r.innerWidth})`);
	if (r.view && r.view.scrollWidth > r.view.clientWidth + 1) out.push(`the view scrolls sideways (scrollWidth ${r.view.scrollWidth}, clientWidth ${r.view.clientWidth})`);
	if (base?.heading && root.heading.height > base.heading.height + 1) out.push(`the band is taller (${root.heading.height}) than at the widest (${base.heading.height}): it wraps`);
	for (const [what, p] of [
		['the root name', root.namePart],
		['the count', root.countPart],
	] as const) {
		if (!p) continue;
		// what is seen of the part: a title that cuts its overflow hides what runs past its own box
		const titleCuts = cutsOverflow(root.titleOverflowX) && root.titleBox !== null;
		const seenLeft = titleCuts ? Math.max(p.box.left, root.titleBox!.left) : p.box.left;
		const seenRight = titleCuts ? Math.min(p.box.right, root.titleBox!.right) : p.box.right;
		if (seenRight - seenLeft > 0 && seenRight > s.box.left + EPS && seenLeft < s.box.right - EPS) out.push(`${what} (${seenLeft}–${seenRight}) runs under the summary (${s.box.left}–${s.box.right})`);
		if (p.box.width > 0 && p.box.width < p.textWidth - 1 && !cutsOverflow(p.overflowX) && !cutsOverflow(root.titleOverflowX)) out.push(`${what} is squeezed (${p.box.width} of ${p.textWidth}) but not cut (overflow-x ${p.overflowX}): its text is drawn past its box`);
	}
	return out;
}

// --- the run -------------------------------------------------------------------------------------

describe('要件114 gate: a folded root heading shows the one state of its sessions; an open one does not', function () {
	this.timeout(480_000);
	let opened = false;
	let ex: Expect | null = null;
	let home = FX_HOME;
	/** The steps so far went through (a later `it` needs the state the earlier ones left). */
	let listed = false;
	let foldedAll = false;
	let afterCopy = false;

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		try {
			ex = readExpect();
			home = fixturesHome();
		} catch (e) {
			judge('setup', 'the req114 fixtures are there (<home>/.req94s2b/req114-expect.json)', false, { home: FX_HOME, error: String(e) });
		}
		fact('setup', 'the app is up with the req94s2b + req114 fixtures', { variant: VARIANT, home, expect: ex, pid: appPid() });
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

	it('G0: the Agents window opens (Window ▸ Agents / agents_show_window)', async () => {
		opened = await openAgentsWindow('G0');
	});

	it('P: the 9 groups are listed, open, and no open heading shows a summary (AC-114-2)', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		if (!ex) throw new Error('no req114 fixtures');
		const groups = ex.groups;
		// a home used before may hold folded roots: open them first
		const first = await readWindow();
		for (const root of first.roots) {
			if (root.expanded === 'false' && root.name !== null) {
				await readWindow(null, root.name, AFTER_PRESS_MS);
				fact('P', `${root.name} was folded at the start; it is opened first`, {});
			}
		}
		const rowsOk = (r: Reading) =>
			groups.every((g) => {
				const root = rootOf(r, g.name);
				return root?.expanded === 'true' && root.title === g.title && g.rows.every((want) => root.rows.find((row) => row.name === want.name)?.status === fullOf(want.before));
			});
		const { met, reading } = await waitForReading(rowsOk, 45_000);
		if (!judge('P', 'the 9 groups are listed within 45 s, open, each with its heading (name and counts) and its rows in their states', met, { roots: reading.roots.map((r) => ({ title: r.title, expanded: r.expanded, rows: r.rows.map((x) => [x.name, x.status]) })) })) return;
		listed = true;
		for (const g of groups) openRows.set(g.name, rootOf(reading, g.name)?.rows ?? []);
		judge('P', 'no open heading shows a summary: the window holds no agents-root-status', reading.summariesInWindow === 0 && reading.roots.every((r) => r.summaries === 0), { summariesInWindow: reading.summariesInWindow });
		for (const g of groups) {
			const root = rootOf(reading, g.name);
			judge('P', `${g.name}: the path on hover is the root's (${g.path === null ? 'none for Other' : tilde(g.path, home)})`, (root?.hover ?? null) === (g.path === null ? null : tilde(g.path, home)), { hover: root?.hover ?? null });
		}
		const wait = groups.find((g) => g.before === 'first_waiting');
		if (wait) {
			const firstRow = openRows.get(wait.name)?.[0];
			const state = wait.rows.find((x) => x.name === firstRow?.name)?.before;
			judge('P', `${wait.name}: its first row is one of its waiting rows (two kinds of waiting in the group)`, !!state && (TOKEN_OF[state.kind] ?? '') === 'warning' && new Set(wait.rows.filter((x) => TOKEN_OF[x.before.kind] === 'warning').map((x) => x.before.label)).size >= 2, { firstRow, state });
		}
		// the rows' colours, to compare the summaries with
		for (const [key, theme] of THEMES) {
			const r = theme === null ? reading : await readWindow(theme);
			keepRowColors(key, r, groups, 'before');
			if (theme !== null) fact('P', `the rows' colours with <html data-theme="${theme}">`, { colors: Object.fromEntries(rowColors[key]) });
		}
		fact('P', 'screenshot of the Agents window, every root open', { file: await shot('req114-open') });
	});

	it('F: pressing a heading folds its root and the summary is there 150 ms later — the expected state, in its colour; the counts stay (AC-114-1〜4)', async () => {
		if (!ex || !listed) throw new Error('the groups were not listed');
		const groups = ex.groups;
		for (const g of groups) {
			const r = await readWindow(null, g.name, AFTER_PRESS_MS);
			const root = rootOf(r, g.name);
			const want = wantSummary(g, 'before');
			judge('F', `${g.name}: pressed, it is folded ${AFTER_PRESS_MS} ms later (aria-expanded=false, no rows)`, r.pressed === true && root?.expanded === 'false' && !root.hasList && root.rows.length === 0, { pressed: r.pressed, root });
			judge('F', `${g.name}: folded, its heading still reads "${g.title}" (AC-114-4)`, root?.title === g.title, { title: root?.title ?? null });
			if (want === null) {
				judge('F', `${g.name}: every row Unknown — no summary`, root?.summaries === 0, { summaries: root?.summaries ?? null });
				continue;
			}
			judge('F', `${g.name}: the summary "${want ? headOf(want) : '?'}" is there ${AFTER_PRESS_MS} ms after the press (no new list needed)`, !!want && root?.summaries === 1 && root.summary?.text === headOf(want), { text: root?.summary?.text ?? null, summaries: root?.summaries ?? null });
			judge('F', `${g.name}: the summary is its own element inside the heading button, right after the title, not part of the title`, !!root?.summary && root.summary.inHeading && root.summary.afterTitle && !root.summary.inTitle, { summary: root?.summary ?? null });
		}
		const all = await readWindow();
		const withSummary = groups.filter((g) => wantSummary(g, 'before') !== null).length;
		foldedAll = judge('F', `every root folded: ${withSummary} summaries and no row in the window`, all.roots.every((r) => r.expanded === 'false') && all.summariesInWindow === withSummary && all.rowsInWindow === 0, { summariesInWindow: all.summariesInWindow, rowsInWindow: all.rowsInWindow });
		for (const [key, theme] of THEMES) {
			const r = theme === null ? all : await readWindow(theme);
			const where = `${key === 'shown' ? `as shown (data-theme=${r.theme ?? 'none'})` : `data-theme=${theme}`}`;
			judgeTokens('F', where, r);
			judgeSummaries('F', where, key, r, groups, 'before');
		}
		for (const theme of ['light', 'dark'] as const) fact('F', `screenshot, every root folded, data-theme=${theme}`, { file: await shotIn(theme, `req114-folded-before-${theme}`) });
	});

	it('U: the list is written again — the folded summaries change at the next refresh, nothing opened (AC-114-5)', async () => {
		if (!ex || !foldedAll) throw new Error('the roots were not all folded');
		const groups = ex.groups;
		copyAfter(ex);
		fact('U', `${ex.local_after} copied over ${ex.local} (${ex.flip.join(', ')}: busy → idle)`, {});
		const changing = groups.filter((g) => JSON.stringify(g.before) !== JSON.stringify(g.after));
		const changed = (r: Reading) =>
			changing.every((g) => {
				const want = wantSummary(g, 'after');
				return !!want && rootOf(r, g.name)?.summary?.text === headOf(want);
			});
		const t0 = Date.now();
		const { met, reading } = await waitForReading(changed, 30_000);
		for (const g of changing) {
			const was = wantSummary(g, 'before');
			const now = wantSummary(g, 'after');
			judge('U', `${g.name}: the folded summary turns from "${was ? headOf(was) : 'none'}" to "${now ? headOf(now) : 'none'}" within 30 s of the new list`, !!now && rootOf(reading, g.name)?.summary?.text === headOf(now), { text: rootOf(reading, g.name)?.summary?.text ?? null, ms: Date.now() - t0 });
		}
		judge('U', 'two groups change (Working → Error with a Done row next to it; Working → Done)', changing.length === 2, { changing: changing.map((g) => g.name) });
		if (!met) return;
		afterCopy = true;
		judge('U', 'nothing was opened for it: every root still folded, no row in the window', reading.roots.every((r) => r.expanded === 'false') && reading.rowsInWindow === 0, { rowsInWindow: reading.rowsInWindow });
		for (const g of groups) judge('U', `${g.name}: the heading still reads "${g.title}"`, rootOf(reading, g.name)?.title === g.title, { title: rootOf(reading, g.name)?.title ?? null });
		for (const [key, theme] of THEMES) {
			const r = theme === null ? reading : await readWindow(theme);
			const where = `${key === 'shown' ? `as shown (data-theme=${r.theme ?? 'none'})` : `data-theme=${theme}`}`;
			judgeTokens('U', where, r);
			judgeSummaries('U', where, key, r, groups, 'after');
			for (const g of groups) summaryColors[key].set(g.name, rootOf(r, g.name)?.summary?.pieces.map((p) => p.color) ?? []);
		}
		for (const theme of ['light', 'dark'] as const) fact('U', `screenshot, every root folded, after the new list, data-theme=${theme}`, { file: await shotIn(theme, `req114-folded-after-${theme}`) });
	});

	it('O: pressing a folded heading opens it and the summary is gone 150 ms later; its rows are what the summary was decided from; folded again it is back (AC-114-2)', async () => {
		if (!ex || !afterCopy) throw new Error('the new list did not come');
		const groups = ex.groups;
		for (const g of groups) {
			const open = await readWindow(null, g.name, AFTER_PRESS_MS);
			const root = rootOf(open, g.name);
			judge('O', `${g.name}: pressed, it is open ${AFTER_PRESS_MS} ms later and its summary is gone`, open.pressed === true && root?.expanded === 'true' && root.summaries === 0, { pressed: open.pressed, expanded: root?.expanded ?? null, summaries: root?.summaries ?? null });
			judge('O', `${g.name}: open, its heading still reads "${g.title}"`, root?.title === g.title, { title: root?.title ?? null });
			judge('O', `${g.name}: only the open root shows no summary; the folded ones keep theirs`, open.summariesInWindow === groups.filter((x) => x.name !== g.name && wantSummary(x, 'after') !== null).length, { summariesInWindow: open.summariesInWindow });
			const rowsMatch = g.rows.length === (root?.rows.length ?? -1) && g.rows.every((want) => root?.rows.find((row) => row.name === want.name)?.status === fullOf(want.after));
			judge('O', `${g.name}: its rows are ${g.rows.map((x) => fullOf(x.after)).join(' / ')}`, rowsMatch, { rows: root?.rows.map((x) => [x.name, x.status]) ?? null });
			openRows.set(g.name, root?.rows ?? []);
			const want = wantSummary(g, 'after');
			if (want) {
				// the representative row: the first row of that state in the group's order
				const repIndex = root?.rows.findIndex((row) => (row.status ?? '').startsWith(headOf(want))) ?? -1;
				for (const [key, theme] of THEMES) {
					const r = theme === null ? open : await readWindow(theme);
					const rep = rootOf(r, g.name)?.rows[repIndex];
					const repColor = rep?.headColor ?? null;
					const was = summaryColors[key].get(g.name) ?? [];
					judge('O', `${g.name} (${key}): the folded summary had the colour of its representative row "${headOf(want)}"`, repColor !== null && was.length > 0 && was.every((c) => c === repColor), { summary: was, row: rep ?? null });
				}
			}
			const again = await readWindow(null, g.name, AFTER_PRESS_MS);
			const back = rootOf(again, g.name);
			judge('O', `${g.name}: pressed once more it is folded and ${want ? `the summary "${headOf(want)}" is back` : 'still shows no summary'}`, back?.expanded === 'false' && (want ? back.summaries === 1 && back.summary?.text === headOf(want) : back.summaries === 0), { expanded: back?.expanded ?? null, text: back?.summary?.text ?? null });
		}
		// a real (webdriver) click on a summary: it is part of the band
		const target = ex.long;
		const before = await readWindow();
		const index = before.roots.filter((r) => r.summaries > 0).findIndex((r) => r.name === target);
		let clicked = 'not found';
		if (index >= 0) {
			try {
				const els = await browser.$$('[data-testid="agents-root-status"]');
				await els[index]!.click();
				clicked = 'webdriver click';
			} catch (e) {
				clicked = `webdriver click threw: ${String(e)}`;
			}
		}
		const { met, reading } = await waitForReading((r) => rootOf(r, target)?.expanded === 'true', 3_000);
		judge('O', `a webdriver click on the summary of ${target} opens the root (the summary is part of the band)`, clicked === 'webdriver click' && met && rootOf(reading, target)?.summaries === 0, { clicked, root: rootOf(reading, target) ?? null });
		if (rootOf(reading, target)?.expanded === 'true') await readWindow(null, target, AFTER_PRESS_MS);
		const end = await readWindow();
		judge('O', 'every root is folded again at the end', end.roots.every((r) => r.expanded === 'false') && end.rowsInWindow === 0, { expanded: end.roots.map((r) => [r.name, r.expanded]) });
	});

	it('W: from wide to the narrowest window, every folded heading shows its whole summary; the count is squeezed before the root name (契約3)', async () => {
		if (!ex || !afterCopy) throw new Error('the new list did not come');
		const groups = ex.groups.filter((g) => wantSummary(g, 'after') !== null);
		const rect0 = await browser.getWindowRect();
		const inner0 = await innerWidth();
		const steps: Step[] = [];
		try {
			for (let asked = 900; asked >= 320; asked -= 20) {
				const inner = await setInnerWidth(asked);
				steps.push({ asked, inner, reading: await readWindow() });
			}
			const widths = steps.map((s) => s.inner);
			const widest = Math.max(...widths);
			const narrowest = Math.min(...widths);
			fact('W', 'the widths the window took', { asked: steps.map((s) => s.asked), inner: widths, inner0, rect0 });
			if (!judge('W', 'the window takes the widths asked through webdriver: 600 px or wider down to 340 px or narrower, 10 widths or more', widest >= 600 && narrowest <= 340 && new Set(widths).size >= 10, { widest, narrowest, distinct: new Set(widths).size })) return;
			const base = steps.find((s) => s.inner === widest)!;
			judge('W', 'every root stays folded through the resizing', steps.every((s) => s.reading.roots.every((r) => r.expanded === 'false')), {});

			// every folded heading, at every width: the whole summary inside the band
			const problems: string[] = [];
			for (const s of steps) {
				for (const g of groups) {
					const root = rootOf(s.reading, g.name);
					const why = root ? summaryProblems(root, s.reading, rootOf(base.reading, g.name)) : ['the root is not listed'];
					for (const w of why) problems.push(`${s.inner}px ${g.name}: ${w}`);
				}
			}
			judge('W', `at every width from ${widest}px to ${narrowest}px, every folded heading (${groups.length}) shows its whole summary on one line inside the band`, problems.length === 0, { problems: problems.slice(0, 40), count: problems.length });

			// the heading with the long root name: the count gives way before the name
			const long = ex.long;
			const at = (s: Step) => rootOf(s.reading, long);
			const b = at(base);
			const measured = !!b?.namePart && !!b.countPart && !!b.summary && steps.every((s) => !!at(s)?.namePart && !!at(s)?.countPart);
			if (!judge('W', `${long}: the root name and the count are each in an element of their own (measured at every width)`, measured, { base: b ?? null })) return;
			const baseName = b!.namePart!.box.width;
			const baseCount = b!.countPart!.box.width;
			judge('W', `${long} at ${widest}px: nothing is squeezed (the name, the count and the summary have the width their text needs) and a space stays between the name and the count`, baseName >= b!.namePart!.textWidth - 1 && baseCount >= b!.countPart!.textWidth - 1 && b!.summary!.box.width >= b!.summary!.textWidth - 1 && b!.countPart!.box.left - b!.namePart!.box.right >= 2, { name: b!.namePart, count: b!.countPart, summary: b!.summary });
			const series = steps.map((s) => ({ inner: s.inner, name: at(s)!.namePart!.box.width, count: at(s)!.countPart!.box.width, summary: at(s)!.summary?.box.width ?? null }));
			const minCount = Math.min(...series.map((x) => x.count));
			const nameSqueezedEarly = series.filter((x) => baseName - x.name > 2 && x.count > Math.max(0.25 * baseCount, minCount + 2));
			const countFirst = series.filter((x) => baseName - x.name <= 2 && baseCount - x.count > 3);
			fact('W', `${long}: the widths of the name, the count and the summary at each window width`, { baseName, baseCount, series });
			judge('W', `${long}: at some width the count is squeezed while the root name is whole`, countFirst.length > 0, { widths: countFirst.map((x) => x.inner) });
			judge('W', `${long}: at no width is the root name squeezed while the count still has room`, nameSqueezedEarly.length === 0, { at: nameSqueezedEarly });
			const last = series.find((x) => x.inner === narrowest)!;
			fact('W', `${long} at ${narrowest}px`, { nameSqueezedBy: baseName - last.name, count: last.count, summary: last.summary });
			fact('W', `screenshot at ${narrowest}px, every root folded`, { file: await shot('req114-narrow') });
		} finally {
			await browser.setWindowRect(rect0.x, rect0.y, rect0.width, rect0.height).catch(() => undefined);
			await browser.pause(400);
			const innerBack = await innerWidth();
			judge('W', 'the window’s size is put back', Math.abs(innerBack - inner0) <= 2, { inner0, innerBack });
		}
	});

	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`req114 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
