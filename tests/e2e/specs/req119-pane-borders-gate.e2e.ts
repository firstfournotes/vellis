import { browser } from '@wdio/globals';
import path from 'node:path';
import { colorKey, colorsIn, emitMenu, luminance, report, shot, waitForAppMounted, waitForExplorerRow } from '../gate-helpers';

/**
 * 要件119 AC-119-9 (docs/requirements/req-119.md) — the border between panes, checked on a webdriver build on a real
 * screen by WebKit's own `getComputedStyle`: a window split up and down, the border between the upper group's body and
 * the lower group's tab strip stands out more than before, and moving the focus swaps the top line of the selected tabs
 * and the dim of the bodies. The jsdom test `src/components/layout/MainArea.req119-pane-borders.wiring.test.ts` resolves
 * the same rules from the sources; this gate reads what WebKit computes.
 *
 * The state: alpha.md opened by a click (it takes the start tab); View ▸ Split Down (its event `menu_split_down`) makes
 * a group below (focused, an empty tab); beta.md opened there by a click (it replaces the empty tab). Clicks are
 * `MouseEvent`s on the Explorer rows. The focus is moved by a `pointerdown` on the other group's body (MainArea focuses
 * the group the pointer goes down in).
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req119-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact), in the theme the window has and with `<html data-theme>` set to light and to dark in turn
 * (put back afterwards). Token values come from a probe element (`background-color: var(--color-tab-strip)` and so on);
 * the distance of two colours is the largest difference of one channel (0–255):
 *   - S   the state: one group; then two groups, one above the other (`[data-testid="split"][data-direction="column"]`,
 *         the second group's top below the first's bottom), alpha.md above, beta.md below (focused)
 *   - B1  (light; 「本文の白と帯の色の差」) the distance between the upper body's ground (`article.viewer` in its shown panel)
 *         and the lower strip's ground is larger than the distance between that body and --color-bg-base (the strip's
 *         colour before 要件119). The lower strip's ground = --color-tab-strip
 *   - B2  the lower strip has a top line 1px solid --color-border-strong; the upper strip (it touches the top of the Main
 *         Area) has none; the strips' bottom lines are 1px solid --color-border-strong
 *   - B3  the line between them is darker than before: the distance between the upper body and --color-border-strong is
 *         larger than between the body and --color-border (in light and in dark); the divider's computed
 *         background-image carries --color-border-strong
 *   - F1  the focused group's selected tab has a top line (an inset box-shadow, or a border-top) carrying --color-accent;
 *         the other group's selected tab one carrying --color-text-muted (not the accent); no strip's box-shadow carries
 *         the accent (the underline at the strip's bottom is gone)
 *   - F2  the opacity of the body of the group not focused (the product of the computed opacity of `article.viewer` in
 *         its shown panel and its ancestors) is 0.62 (±0.01); the focused group's is 1. The tab titles of the group not
 *         focused are --color-text-muted
 *   - F3  after the focus moves to the upper group (pointerdown on its body): F1 and F2 hold with the groups swapped
 *   - one group (before the split): no top line on the strip nor on the selected tab, the body's opacity 1
 *   - screenshots in light and dark of each state (facts)
 *   - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Note (test-writer 2026-12-20): in dark, the new strip (#16171b) is closer to the body (#1b1c20) than the old one
 * (--color-bg-base #101114) — 契約1's values. So B1 (the body against the strip) is judged in light only; in dark the
 * border is told by the lines (B2・B3).
 *
 * 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091 の本文の「直すこと(由谷が選んだ案…)」):
 *   - B1: before, judged in light only. Now also in dark: the strip (--color-tab-strip, #26282e) is lighter than the body
 *         (#1b1c20) and differs from it more than --color-bg-base did (#1091 の 1)
 *   - B2・B3: before, the lines were --color-border-strong. Now they are --color-pane-border (the same value as
 *         --color-border-strong in light; #666b77 in dark, lighter than --color-border-strong) (#1091 の 2)
 *   - F1: before, the focused group's selected tab had a 2px accent top line. Now 3px; the other groups keep the 2px
 *         --color-text-muted line. New: the focused group's strip carries the tint --color-tab-strip-focus in its
 *         computed background-image, the other strips do not (#1091 の 3)
 *   - F2: before, the body of the group not focused was 0.62 in every theme and its tab titles --color-text-muted. Now
 *         0.62 in light and 0.75 in dark (the effective mode: data-theme, else the OS appearance), and the titles are
 *         --color-text-secondary (#1091 の 4・5)
 *   - one group: also no tint on the strip (#1091: one group shows no mark, as before)
 *   The page of a Web tab (a child webview) cannot be read here (要件93 契約13 の 5); its dim is judged by
 *   src/components/WebTabView.issue1091-dim.wiring.test.ts and src-tauri/tests/acceptance_issue1091.rs.
 *
 * Build and run (no screen lock; no real input, no Accessibility permission needed):
 *   pnpm tauri build --debug --no-bundle -f webdriver
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate119
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate119 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req119
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`. axtool is only what lib.sh requires; this spec does not
 * use it.) Fixtures (run-gate-spec.sh `req119`): alpha.md, beta.md in the root. Runs only under that script
 * (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const REPORT = 'req119-report.jsonl';

const uriOf = (rel: string) => `file://${path.join(root, rel).split(path.sep).join('/')}`;

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}

// --- opening files -------------------------------------------------------------------------------

async function clickRow(uri: string, mods: { metaKey?: boolean; altKey?: boolean } = {}): Promise<void> {
	await waitForExplorerRow(uri, { timeout: 15_000 });
	const ok = await browser.execute(
		(u, m) => {
			const row = Array.from(document.querySelectorAll<HTMLElement>('.explorer-item')).find((r) => r.title === u);
			if (!row) return false;
			row.dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1, metaKey: !!m.metaKey, altKey: !!m.altKey }),
			);
			return true;
		},
		uri,
		mods,
	);
	if (!ok) throw new Error(`row ${uri} vanished before the click`);
}

interface GroupShape {
	id: string;
	top: number;
	bottom: number;
	focused: boolean;
	titles: string[];
	activeTitle: string | null;
	panelText: string;
}

async function groups(): Promise<GroupShape[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('[data-testid="main-area"] .group')).map((g) => {
			const tabs = Array.from(g.querySelectorAll<HTMLElement>('.tab-strip .tab'));
			const active = tabs.find((t) => t.classList.contains('active')) ?? null;
			const panel = g.querySelector<HTMLElement>('.tab-panel:not([hidden])');
			const r = g.getBoundingClientRect();
			return {
				id: g.dataset.groupId ?? '',
				top: r.top,
				bottom: r.bottom,
				focused: g.dataset.focused === 'true',
				titles: tabs.map((t) => t.querySelector('.tab-title')?.textContent ?? ''),
				activeTitle: active?.querySelector('.tab-title')?.textContent ?? null,
				panelText: panel?.textContent ?? '',
			};
		}),
	);
}

async function waitForGroups(pred: (gs: GroupShape[]) => boolean, timeout: number): Promise<{ met: boolean; gs: GroupShape[] }> {
	const deadline = Date.now() + timeout;
	let gs = await groups();
	while (!pred(gs)) {
		if (Date.now() >= deadline) return { met: false, gs };
		await browser.pause(300);
		gs = await groups();
	}
	return { met: true, gs };
}

const shows = (g: GroupShape | undefined, title: string, marker: string) =>
	!!g && g.titles.includes(title) && g.activeTitle === title && g.panelText.includes(marker);

// --- reading ---------------------------------------------------------------------------------------

interface Edge {
	w: string;
	s: string;
	c: string;
}
interface GroupReading {
	id: string;
	top: number;
	focused: boolean;
	stripBg: string;
	stripTop: Edge;
	stripBottom: Edge;
	groupTop: Edge;
	stripBoxShadow: string;
	/** The strip's computed background-image (the tint of the focused group = Issue #1091 の 3). */
	stripBgImage: string;
	/** The selected tab's top line: its computed box-shadow, and its border-top width and colour when 2px or more. */
	activeTopLine: string;
	titleColours: string[];
	viewerBg: string | null;
	bodyOpacity: number | null;
}
interface Reading {
	theme: string | null;
	/** The effective mode is dark (data-theme="dark", or no data-theme and the OS dark). */
	dark: boolean;
	tok: {
		base: string;
		surface: string;
		strip: string;
		border: string;
		strong: string;
		pane: string;
		tint: string;
		accent: string;
		muted: string;
		secondary: string;
	};
	dividers: { orientation: string | null; backgroundImage: string; backgroundColor: string }[];
	groups: GroupReading[];
}

async function read(theme: 'light' | 'dark' | null): Promise<Reading> {
	return browser.execute((t) => {
		const html = document.documentElement;
		const before = html.getAttribute('data-theme');
		if (t) html.setAttribute('data-theme', t);
		try {
			const area = document.querySelector('[data-testid="main-area"]') ?? document.body;
			const probe = document.createElement('div');
			probe.style.position = 'absolute';
			probe.style.width = '1px';
			probe.style.height = '1px';
			probe.style.pointerEvents = 'none';
			area.appendChild(probe);
			const tokenOf = (prop: string, value: string) => {
				probe.style.setProperty(prop, value);
				const v = getComputedStyle(probe).getPropertyValue(prop);
				probe.style.removeProperty(prop);
				return v;
			};
			const tok = {
				base: tokenOf('background-color', 'var(--color-bg-base)'),
				surface: tokenOf('background-color', 'var(--color-bg-surface)'),
				strip: tokenOf('background-color', 'var(--color-tab-strip)'),
				border: tokenOf('color', 'var(--color-border)'),
				strong: tokenOf('color', 'var(--color-border-strong)'),
				pane: tokenOf('color', 'var(--color-pane-border)'),
				tint: tokenOf('color', 'var(--color-tab-strip-focus)'),
				accent: tokenOf('color', 'var(--color-accent)'),
				muted: tokenOf('color', 'var(--color-text-muted)'),
				secondary: tokenOf('color', 'var(--color-text-secondary)'),
			};
			probe.remove();
			const edge = (cs: CSSStyleDeclaration, side: 'top' | 'bottom') => ({
				w: cs.getPropertyValue(`border-${side}-width`),
				s: cs.getPropertyValue(`border-${side}-style`),
				c: cs.getPropertyValue(`border-${side}-color`),
			});
			const opacityOf = (el: Element | null): number | null => {
				if (!el) return null;
				let product = 1;
				for (let e: Element | null = el; e; e = e.parentElement) product *= Number(getComputedStyle(e).opacity || '1');
				return product;
			};
			const gs = Array.from(area.querySelectorAll<HTMLElement>('.group')).map((g) => {
				const strip = g.querySelector<HTMLElement>('.tab-strip')!;
				const scs = getComputedStyle(strip);
				const active = strip.querySelector<HTMLElement>('.tab.active');
				const acs = active ? getComputedStyle(active) : null;
				const viewer = g.querySelector<HTMLElement>('.tab-panel:not([hidden]) article.viewer');
				const topBorder = acs && parseFloat(acs.borderTopWidth) >= 2 && acs.borderTopStyle !== 'none' ? ` | border-top ${acs.borderTopWidth} ${acs.borderTopColor}` : '';
				return {
					id: g.dataset.groupId ?? '',
					top: g.getBoundingClientRect().top,
					focused: g.dataset.focused === 'true',
					stripBg: scs.backgroundColor,
					stripTop: edge(scs, 'top'),
					stripBottom: edge(scs, 'bottom'),
					groupTop: edge(getComputedStyle(g), 'top'),
					stripBoxShadow: scs.boxShadow,
					stripBgImage: scs.backgroundImage,
					activeTopLine: acs ? `${acs.boxShadow}${topBorder}` : '',
					titleColours: Array.from(strip.querySelectorAll<HTMLElement>('.tab .tab-title')).map((x) => getComputedStyle(x).color),
					viewerBg: viewer ? getComputedStyle(viewer).backgroundColor : null,
					bodyOpacity: opacityOf(viewer),
				};
			});
			const dividers = Array.from(area.querySelectorAll<HTMLElement>('[data-testid="group-divider"]')).map((d) => {
				const cs = getComputedStyle(d);
				return { orientation: d.getAttribute('aria-orientation'), backgroundImage: cs.backgroundImage, backgroundColor: cs.backgroundColor };
			});
			const mode = html.getAttribute('data-theme');
			const dark = mode === 'dark' || (mode !== 'light' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
			return { theme: mode, dark, tok, dividers, groups: gs };
		} finally {
			if (t) {
				if (before === null) html.removeAttribute('data-theme');
				else html.setAttribute('data-theme', before);
			}
		}
	}, theme) as Promise<Reading>;
}

async function setTheme(theme: string | null): Promise<string | null> {
	return browser.execute((t) => {
		const html = document.documentElement;
		const was = html.getAttribute('data-theme');
		if (t === null) html.removeAttribute('data-theme');
		else html.setAttribute('data-theme', t);
		return was;
	}, theme);
}

async function shotIn(theme: 'light' | 'dark', name: string): Promise<string> {
	const was = await setTheme(theme);
	await browser.pause(400);
	try {
		return await shot(name);
	} finally {
		await setTheme(was);
	}
}

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && colorKey(a) !== null && colorKey(a) === colorKey(b);
/** The largest difference of one channel (0–255); null when either is not a colour. */
function distance(a: string | null | undefined, b: string | null | undefined): number | null {
	const ka = a ? colorKey(a) : null;
	const kb = b ? colorKey(b) : null;
	if (!ka || !kb) return null;
	const pa = ka.split(',').map(Number);
	const pb = kb.split(',').map(Number);
	return Math.max(...[0, 1, 2].map((i) => Math.abs((pa[i] ?? 0) - (pb[i] ?? 0))));
}
const hairline = (e: Edge, colour: string) => e.w === '1px' && e.s === 'solid' && same(e.c, colour);
/** The thickness of the selected tab's top line: the y offset of an inset box-shadow, else the border-top width (0 = none). */
function topLinePx(line: string): number {
	for (const one of line.split(/,(?![^(]*\))/)) {
		if (!/\binset\b/.test(one)) continue;
		const lengths = (one.replace(/rgba?\([^)]*\)/g, ' ').match(/-?[\d.]+px/g) ?? []).map((t) => parseFloat(t));
		const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
		if (x === 0 && y > 0 && blur === 0 && spread === 0) return y;
	}
	const border = /border-top (-?[\d.]+)px/.exec(line);
	return border ? parseFloat(border[1]!) : 0;
}
/** The dim of the body of a group not focused (Issue #1091 の 4): 0.62 in light, 0.75 in dark. */
const dimOf = (s: Reading) => (s.dark ? 0.75 : 0.62);
const noLine = (e: Edge) => e.s === 'none' || e.s === 'hidden' || parseFloat(e.w) === 0;

// --- judgements -----------------------------------------------------------------------------------

function judgeFocus(gate: string, s: Reading): void {
	const accent = colorKey(s.tok.accent);
	const muted = colorKey(s.tok.muted);
	judge(gate, 'exactly one group is focused (data-focused="true")', s.groups.filter((g) => g.focused).length === 1, { groups: s.groups.map((g) => [g.id, g.focused]) });
	for (const g of s.groups) {
		const where = `group ${g.id} (${g.focused ? 'focused' : 'not focused'})`;
		const lineColours = colorsIn(g.activeTopLine);
		const tint = colorKey(s.tok.tint);
		const tinted = tint !== null && colorsIn(g.stripBgImage).includes(tint);
		if (g.focused) {
			judge(gate, `${where}: F1 the selected tab's top line carries --color-accent`, accent !== null && lineColours.includes(accent), { topLine: g.activeTopLine, accent: s.tok.accent });
			// Issue #1091 の 3 で改めた: 2px → 3px
			judge(gate, `${where}: F1 the selected tab's top line is 3px (Issue #1091)`, topLinePx(g.activeTopLine) === 3, { topLine: g.activeTopLine, px: topLinePx(g.activeTopLine) });
			judge(gate, `${where}: F1 the strip carries the tint --color-tab-strip-focus (Issue #1091)`, tinted, { backgroundImage: g.stripBgImage, tint: s.tok.tint });
			judge(gate, `${where}: F2 the body's opacity is 1`, g.bodyOpacity !== null && Math.abs(g.bodyOpacity - 1) <= 0.01, { opacity: g.bodyOpacity });
		} else {
			judge(gate, `${where}: F1 the selected tab's top line carries --color-text-muted, not the accent`, muted !== null && lineColours.includes(muted) && (accent === null || !lineColours.includes(accent)), {
				topLine: g.activeTopLine,
				muted: s.tok.muted,
				accent: s.tok.accent,
			});
			judge(gate, `${where}: F1 the selected tab's top line stays 2px`, topLinePx(g.activeTopLine) === 2, { topLine: g.activeTopLine, px: topLinePx(g.activeTopLine) });
			judge(gate, `${where}: F1 the strip carries no tint (Issue #1091)`, !tinted, { backgroundImage: g.stripBgImage, tint: s.tok.tint });
			// Issue #1091 の 4 で改めた: 0.62 in every theme → 0.62 in light, 0.75 in dark
			const want = dimOf(s);
			judge(gate, `${where}: F2 the body's opacity is ${want} (${s.dark ? 'dark' : 'light'}; Issue #1091)`, g.bodyOpacity !== null && Math.abs(g.bodyOpacity - want) <= 0.01, { opacity: g.bodyOpacity, want });
			// Issue #1091 の 5 で改めた: --color-text-muted → --color-text-secondary
			judge(gate, `${where}: F2 the tab titles are --color-text-secondary (Issue #1091)`, g.titleColours.length > 0 && g.titleColours.every((c) => same(c, s.tok.secondary)), { titles: g.titleColours, secondary: s.tok.secondary });
		}
		judge(gate, `${where}: F1 the strip's box-shadow carries no accent (no underline at its bottom)`, accent === null || !colorsIn(g.stripBoxShadow).includes(accent), { boxShadow: g.stripBoxShadow });
	}
}

function judgeBorder(gate: string, s: Reading): void {
	fact(gate, 'tokens', { theme: s.theme, tok: s.tok });
	const sorted = [...s.groups].sort((a, b) => a.top - b.top);
	const [upper, lower] = sorted;
	if (!judge(gate, 'two groups are read', !!upper && !!lower, { groups: s.groups.length })) return;
	fact(gate, 'the reading', { upper, lower, dividers: s.dividers });
	judge(gate, "the upper body's ground is read (article.viewer)", upper!.viewerBg !== null, { viewerBg: upper!.viewerBg });
	judge(gate, "B1 the lower strip's ground = --color-tab-strip", same(lower!.stripBg, s.tok.strip), { stripBg: lower!.stripBg, strip: s.tok.strip });
	// Issue #1091 の 1 で改めた: B1 was judged in light only. Now in dark too (the strip #26282e is lighter than the body).
	const now = distance(upper!.viewerBg, lower!.stripBg);
	const before = distance(upper!.viewerBg, s.tok.base);
	judge(gate, 'B1 the upper body and the lower strip differ more than the body and the strip before (--color-bg-base)', now !== null && before !== null && now > before, { now, before, body: upper!.viewerBg, strip: lower!.stripBg, base: s.tok.base });
	if (s.dark && upper!.viewerBg) {
		judge(gate, 'B1 (dark) the strip is lighter than the body (Issue #1091)', luminance(lower!.stripBg) > luminance(upper!.viewerBg), { strip: lower!.stripBg, body: upper!.viewerBg });
	}
	// Issue #1091 の 2 で改めた: the lines --color-border-strong → --color-pane-border
	const pane = s.tok.pane;
	const lowerTop = hairline(lower!.stripTop, pane) ? lower!.stripTop : lower!.groupTop;
	judge(gate, 'B2 the lower strip has a top line 1px solid --color-pane-border (the strip or its group)', hairline(lowerTop, pane), { stripTop: lower!.stripTop, groupTop: lower!.groupTop, pane });
	judge(gate, 'B2 the upper strip (the top of the Main Area) has no top line', noLine(upper!.stripTop) && noLine(upper!.groupTop), { stripTop: upper!.stripTop, groupTop: upper!.groupTop });
	for (const g of sorted) judge(gate, `B2 group ${g.id}: the strip's bottom line is 1px solid --color-pane-border`, hairline(g.stripBottom, pane), { bottom: g.stripBottom });
	const lineNow = distance(upper!.viewerBg, pane);
	const lineBefore = distance(upper!.viewerBg, s.tok.border);
	judge(gate, 'B3 the line (--color-pane-border) stands out from the body more than the line before (--color-border)', lineNow !== null && lineBefore !== null && lineNow > lineBefore, { now: lineNow, before: lineBefore });
	if (s.dark) {
		const strongNow = distance(upper!.viewerBg, s.tok.strong);
		judge(gate, 'B3 (dark) the line stands out from the body more than --color-border-strong (a step lighter; Issue #1091)', lineNow !== null && strongNow !== null && lineNow > strongNow, { pane: lineNow, strong: strongNow });
	} else {
		judge(gate, 'B3 (light) the line is --color-border-strong as before (Issue #1091)', same(pane, s.tok.strong), { pane, strong: s.tok.strong });
	}
	const paneKey = colorKey(pane);
	const horizontal = s.dividers.filter((d) => d.orientation === 'horizontal');
	judge(gate, "B3 the divider's line (background-image) carries --color-pane-border", horizontal.length === 1 && paneKey !== null && colorsIn(horizontal[0]!.backgroundImage).includes(paneKey), { dividers: s.dividers, pane });
}

async function judgeAllThemes(gate: string, judgeOne: (g: string, s: Reading) => void, shotName: string): Promise<void> {
	const shown = await read(null);
	judgeOne(`${gate} as shown (data-theme=${shown.theme ?? 'none'}, ${shown.dark ? 'dark' : 'light'})`, shown);
	for (const theme of ['light', 'dark'] as const) {
		const s = await read(theme);
		judge(`${gate} data-theme=${theme}`, `the reading was taken with data-theme=${theme}`, s.theme === theme && s.dark === (theme === 'dark'), { theme: s.theme, dark: s.dark });
		judgeOne(`${gate} data-theme=${theme}`, s);
		fact(`${gate} data-theme=${theme}`, 'screenshot', { file: await shotIn(theme, `${shotName}-${theme}`) });
	}
	const back = await browser.execute(() => document.documentElement.getAttribute('data-theme'));
	judge(gate, 'the window’s data-theme is put back after the readings', back === shown.theme, { before: shown.theme, after: back });
}

// --- the run -------------------------------------------------------------------------------------

describe('要件119 gate: the border between panes split up and down stands out; the focus swaps the top line and the dim', function () {
	this.timeout(300_000);
	let oneGroupReady = false;
	let splitReady = false;
	let upperId = '';
	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await waitForExplorerRow(uriOf('alpha.md'), { timeout: 30_000 });
		fact('setup', 'the app is up with the fixtures', { root });
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
	});
	after(function () {
		if (!DEVICE) return;
		report(REPORT, { gate: 'teardown', fails });
	});

	it('S: one group (alpha.md by a click)', async () => {
		await clickRow(uriOf('alpha.md'));
		const a = await waitForGroups((gs) => gs.length === 1 && shows(gs[0], 'alpha.md', 'The alpha file'), 20_000);
		oneGroupReady = judge('S', 'alpha.md opens in one group', a.met, { groups: a.gs });
		await browser.pause(400);
	});

	it('one group: no top line on the strip nor on the selected tab, the body not dimmed', async () => {
		if (!oneGroupReady) throw new Error('the one-group state was not reached');
		for (const theme of [null, 'light', 'dark'] as const) {
			const s = await read(theme);
			const g = s.groups[0]!;
			const gate = `one group data-theme=${s.theme ?? 'none'}`;
			judge(gate, 'the strip has no top line', noLine(g.stripTop) && noLine(g.groupTop), { stripTop: g.stripTop, groupTop: g.groupTop });
			const colours = colorsIn(g.activeTopLine);
			judge(gate, 'the selected tab has no accent / muted top line', ![s.tok.accent, s.tok.muted].some((c) => colours.includes(colorKey(c) ?? '-')), { topLine: g.activeTopLine });
			judge(gate, "the body's opacity is 1", g.bodyOpacity !== null && Math.abs(g.bodyOpacity - 1) <= 0.01, { opacity: g.bodyOpacity });
			judge(gate, "the strip's ground = --color-tab-strip", same(g.stripBg, s.tok.strip), { stripBg: g.stripBg, strip: s.tok.strip });
			const tint = colorKey(s.tok.tint);
			judge(gate, 'the strip carries no tint (Issue #1091: one group shows no mark)', tint === null || !colorsIn(g.stripBgImage).includes(tint), { backgroundImage: g.stripBgImage, tint: s.tok.tint });
		}
	});

	it('S: two groups up and down (View ▸ Split Down, then beta.md by a click in the lower group)', async () => {
		if (!oneGroupReady) throw new Error('the one-group state was not reached');
		await emitMenu('menu_split_down');
		const split = await waitForGroups((gs) => gs.length === 2 && gs[1]!.focused, 20_000);
		judge('S', 'View ▸ Split Down makes a second group, focused', split.met, { groups: split.gs });
		await clickRow(uriOf('beta.md'));
		const b = await waitForGroups((gs) => gs.length === 2 && shows(gs.find((g) => g.focused), 'beta.md', 'The beta file'), 20_000);
		judge('S', 'beta.md opens in the focused (lower) group', b.met, { groups: b.gs });
		const column = await browser.execute(() => !!document.querySelector('[data-testid="main-area"] [data-testid="split"][data-direction="column"]'));
		const sorted = [...b.gs].sort((x, y) => x.top - y.top);
		const upDown = sorted.length === 2 && sorted[1]!.top >= sorted[0]!.bottom - 3;
		judge('S', 'the two groups are one above the other (a column split; the second below the first)', column && upDown, { column, rects: b.gs.map((g) => [g.top, g.bottom]) });
		judge('S', 'alpha.md is above and not focused, beta.md below and focused', shows(sorted[0], 'alpha.md', 'The alpha file') && !sorted[0]!.focused && !!sorted[1]?.focused, { groups: sorted });
		upperId = sorted[0]?.id ?? '';
		splitReady = b.met && column && upDown;
		await browser.pause(400);
	});

	it('B1–B3: the border between the upper body and the lower strip, in the window’s theme and with light / dark set', async () => {
		if (!splitReady) throw new Error('the split state was not reached');
		await judgeAllThemes('border', judgeBorder, 'req119-border');
	});

	it('F1–F2: the focus on the lower group', async () => {
		if (!splitReady) throw new Error('the split state was not reached');
		await judgeAllThemes('focus below', judgeFocus, 'req119-focus-below');
	});

	it('F3: the focus moved to the upper group (pointerdown on its body) — the marks and the dim swap', async () => {
		if (!splitReady) throw new Error('the split state was not reached');
		const sent = await browser.execute((id) => {
			const body = document.querySelector<HTMLElement>(`[data-testid="main-area"] .group[data-group-id="${id}"] .group-body`);
			if (!body) return false;
			body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true }));
			body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true }));
			return true;
		}, upperId);
		judge('F3', 'a pointerdown went to the upper group’s body', sent, { upperId });
		const moved = await waitForGroups((gs) => gs.find((g) => g.id === upperId)?.focused === true, 10_000);
		judge('F3', 'the upper group is focused', moved.met, { groups: moved.gs });
		await browser.pause(300);
		await judgeAllThemes('F3 focus above', judgeFocus, 'req119-focus-above');
	});

	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`req119 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
