import { browser } from '@wdio/globals';
import path from 'node:path';
import { colorKey, colorsIn, luminance, report, shot, waitForAppMounted, waitForExplorerRow } from '../gate-helpers';

/**
 * Issue #969 (由谷の決定 2026-12-08) — the tab colours, checked on a webdriver build on a real screen by WebKit's own
 * `getComputedStyle`: in light and in dark, the selected tab has the body's ground (white in light) and the unselected
 * tabs one step darker (grey in light), so the selected tab reads as joined to the body. The same rule for the tab
 * lists of groups split left and right (every group's list is the one TabStrip; the jsdom test
 * `src/components/layout/TabStrip.issue969-colors.test.ts` resolves the same from the sources).
 *
 * The state: alpha.md opened by a click (it takes the start tab) and beta.md by Command + click (a new tab) = one group
 * with two tabs; then gamma.md by Option + click (to the side: the group splits right) and delta.md by Command + click
 * in the new group = two groups side by side, each with two tabs (the right one focused, so its list has the focus
 * underline). Clicks are `MouseEvent`s on the Explorer rows (the Explorer reads `altKey` / `metaKey` from the click).
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/issue969-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact), for each group, in the theme the window has and with `<html data-theme>` set to light and
 * to dark in turn (put back afterwards). Token values come from a probe element (`background-color:
 * var(--color-bg-surface)` and so on), so every judgement compares computed colours:
 *   - T1  the selected tab's background-color = the body's ground (the computed background of `article.viewer` in the
 *         group's shown tab panel)
 *   - T2  the selected tab's background-color = --color-bg-surface
 *   - T3  each unselected tab's visible ground (its own background when it paints one, else the nearest painted
 *         ancestor = the list's) ≠ the selected tab's
 *   - T4  each unselected tab's visible ground = --color-bg-base
 *   - T5  each unselected tab's visible ground is darker (WCAG relative luminance) than the selected tab's ("一段濃い")
 *   - G1  (guard) the list's bottom line: 1px solid --color-border
 *   - G2  (guard) each tab's right line (the separator): 1px solid --color-border
 *   - G3  (guard) with two groups, the focused group's list has a box-shadow carrying --color-accent (the underline) and
 *         the other list has none
 *   - S   the state: two tabs in one group; then two groups side by side (`[data-testid="split"][data-direction="row"]`,
 *         the second group's left edge right of the first's), each with two tabs
 *   - a tab under the real pointer (`:hover`) is noted as a fact; an unselected tab under it is read from its parent
 *   - screenshots in light and dark of each state
 *   - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Build and run (no screen lock; no real input, no Accessibility permission needed):
 *   pnpm tauri build --debug --no-bundle -f webdriver
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate969
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate969 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh issue969
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`. axtool is only what lib.sh requires; this spec does not
 * use it.) Fixtures (run-gate-spec.sh `issue969`): alpha.md, beta.md, gamma.md, delta.md in the root. Runs only under
 * that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const REPORT = 'issue969-report.jsonl';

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

/** Click the Explorer row of `uri` with a real `MouseEvent` (Option = to the side, Command = a new tab). */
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
	left: number;
	titles: string[];
	activeTitle: string | null;
	panelText: string;
}

/** The groups in document order: id, left edge, tab titles, the selected tab's title, the shown panel's text. */
async function groups(): Promise<GroupShape[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('[data-testid="main-area"] .group')).map((g) => {
			const strip = g.querySelector('.tab-strip');
			const tabs = Array.from(strip?.querySelectorAll<HTMLElement>('.tab') ?? []);
			const active = tabs.find((t) => t.classList.contains('active')) ?? null;
			const panel = g.querySelector<HTMLElement>('.tab-panel:not([hidden])');
			return {
				id: g.dataset.groupId ?? '',
				left: g.getBoundingClientRect().left,
				titles: tabs.map((t) => t.querySelector('.tab-title')?.textContent ?? ''),
				activeTitle: active?.querySelector('.tab-title')?.textContent ?? null,
				panelText: panel?.textContent ?? '',
			};
		}),
	);
}

/** Wait until `pred` holds for the groups (returns the last reading and whether it held). */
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

// --- reading the colours -------------------------------------------------------------------------

interface TabReading {
	title: string;
	active: boolean;
	hover: boolean;
	bg: string;
	/** Its own background when painted (and not under the pointer), else the nearest painted ancestor's. */
	ground: string;
	groundFrom: string;
	borderRight: { w: string; s: string; c: string };
}
interface GroupReading {
	id: string;
	left: number;
	focusedStrip: boolean;
	stripBg: string;
	stripBorderBottom: { w: string; s: string; c: string };
	stripBoxShadow: string;
	viewerBg: string | null;
	tabs: TabReading[];
}
interface Reading {
	theme: string | null;
	tok: { base: string; surface: string; border: string; accent: string };
	groups: GroupReading[];
}

/** Everything judged, read in the page. `theme`: when not null, `<html data-theme>` is set to it for the reading and put back. */
async function readColours(theme: 'light' | 'dark' | null): Promise<Reading> {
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
			const read = (prop: string, value: string) => {
				probe.style.setProperty(prop, value);
				const v = getComputedStyle(probe).getPropertyValue(prop);
				probe.style.removeProperty(prop);
				return v;
			};
			const tok = {
				base: read('background-color', 'var(--color-bg-base)'),
				surface: read('background-color', 'var(--color-bg-surface)'),
				border: read('color', 'var(--color-border)'),
				accent: read('color', 'var(--color-accent)'),
			};
			probe.remove();
			const painted = (bg: string) => {
				if (!bg || bg === 'transparent') return false;
				const m = /rgba\(([^)]+)\)/.exec(bg);
				if (!m) return true;
				const a = Number((m[1] ?? '').split(/[,\s/]+/).filter(Boolean)[3] ?? '1');
				return a > 0;
			};
			const label = (e: Element) =>
				`${e.tagName.toLowerCase()}${Array.from(e.classList)
					.filter((c) => !c.startsWith('svelte-'))
					.map((c) => `.${c}`)
					.join('')}`;
			const groundOf = (start: Element | null): { bg: string; from: string } => {
				for (let e: Element | null = start; e; e = e.parentElement) {
					const bg = getComputedStyle(e).backgroundColor;
					if (painted(bg)) return { bg, from: label(e) };
				}
				return { bg: '', from: '(none painted)' };
			};
			const edge = (cs: CSSStyleDeclaration, side: 'right' | 'bottom') => ({
				w: cs.getPropertyValue(`border-${side}-width`),
				s: cs.getPropertyValue(`border-${side}-style`),
				c: cs.getPropertyValue(`border-${side}-color`),
			});
			const gs = Array.from(area.querySelectorAll<HTMLElement>('.group')).map((g) => {
				const strip = g.querySelector<HTMLElement>('.tab-strip')!;
				const scs = getComputedStyle(strip);
				const viewer = g.querySelector<HTMLElement>('.tab-panel:not([hidden]) article.viewer');
				const tabs = Array.from(strip.querySelectorAll<HTMLElement>('.tab')).map((tab) => {
					const cs = getComputedStyle(tab);
					const active = tab.classList.contains('active');
					const hover = tab.matches(':hover');
					// An unselected tab under the real pointer paints --color-bg-hover; read what lies under it instead.
					const gr = !active && hover ? groundOf(tab.parentElement) : groundOf(tab);
					return {
						title: tab.querySelector('.tab-title')?.textContent ?? '',
						active,
						hover,
						bg: cs.backgroundColor,
						ground: gr.bg,
						groundFrom: gr.from,
						borderRight: edge(cs, 'right'),
					};
				});
				return {
					id: g.dataset.groupId ?? '',
					left: g.getBoundingClientRect().left,
					focusedStrip: strip.classList.contains('focused'),
					stripBg: scs.backgroundColor,
					stripBorderBottom: edge(scs, 'bottom'),
					stripBoxShadow: scs.boxShadow,
					viewerBg: viewer ? getComputedStyle(viewer).backgroundColor : null,
					tabs,
				};
			});
			return { theme: html.getAttribute('data-theme'), tok, groups: gs };
		} finally {
			if (t) {
				if (before === null) html.removeAttribute('data-theme');
				else html.setAttribute('data-theme', before);
			}
		}
	}, theme) as Promise<Reading>;
}

/** Set `<html data-theme>` (null = remove it); returns what it was. */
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
const lum = (c: string): number | null => {
	try {
		return luminance(c);
	} catch {
		return null;
	}
};

function judgeReading(gate: string, s: Reading, twoGroups: boolean): void {
	fact(gate, 'tokens', { theme: s.theme, tok: s.tok });
	if (!judge(gate, 'the tab lists are found', s.groups.length > 0, { groups: s.groups.length })) return;
	for (const g of s.groups) {
		const where = `group ${g.id} (left ${Math.round(g.left)})`;
		const active = g.tabs.find((t) => t.active);
		const others = g.tabs.filter((t) => !t.active);
		fact(gate, `${where}: the reading`, { group: g });
		for (const t of g.tabs.filter((x) => x.hover)) fact(gate, `${where}: "${t.title}" is under the real pointer (:hover)`);
		if (!judge(gate, `${where}: a selected tab and at least one unselected tab`, !!active && others.length > 0, { tabs: g.tabs.map((t) => t.title) })) continue;
		judge(gate, `${where}: the body's ground is read (article.viewer in the shown panel)`, g.viewerBg !== null, { viewerBg: g.viewerBg });
		judge(gate, `${where}: T1 the selected tab = the body's ground`, same(active!.bg, g.viewerBg), { selected: active!.bg, body: g.viewerBg });
		judge(gate, `${where}: T2 the selected tab = --color-bg-surface`, same(active!.bg, s.tok.surface), { selected: active!.bg, surface: s.tok.surface });
		for (const t of others) {
			judge(gate, `${where}: T3 "${t.title}" (unselected) ≠ the selected tab`, !!t.ground && !same(t.ground, active!.bg), {
				unselected: t.ground,
				from: t.groundFrom,
				selected: active!.bg,
			});
			judge(gate, `${where}: T4 "${t.title}" (unselected) = --color-bg-base`, same(t.ground, s.tok.base), { unselected: t.ground, from: t.groundFrom, base: s.tok.base });
			const lu = lum(t.ground);
			const la = lum(active!.bg);
			judge(gate, `${where}: T5 "${t.title}" (unselected) is darker than the selected tab`, lu !== null && la !== null && lu < la, {
				unselected: t.ground,
				selected: active!.bg,
				luminance: { unselected: lu, selected: la },
			});
		}
		const bb = g.stripBorderBottom;
		judge(gate, `${where}: G1 the list's bottom line is 1px solid --color-border`, bb.w === '1px' && bb.s === 'solid' && same(bb.c, s.tok.border), { bottom: bb, border: s.tok.border });
		for (const t of g.tabs) {
			const br = t.borderRight;
			judge(gate, `${where}: G2 "${t.title}"${t.active ? ' (selected)' : ''} keeps its right separator, 1px solid --color-border`, br.w === '1px' && br.s === 'solid' && same(br.c, s.tok.border), {
				right: br,
				border: s.tok.border,
			});
		}
		if (twoGroups) {
			const accent = colorKey(s.tok.accent);
			const carries = accent !== null && colorsIn(g.stripBoxShadow).includes(accent);
			if (g.focusedStrip) {
				judge(gate, `${where}: G3 the focused list keeps its accent underline (box-shadow)`, carries, { boxShadow: g.stripBoxShadow, accent: s.tok.accent });
			} else {
				judge(gate, `${where}: G3 the list not focused has no accent underline`, !carries, { boxShadow: g.stripBoxShadow, accent: s.tok.accent });
			}
		}
	}
	if (twoGroups) judge(gate, 'G3 exactly one list is marked focused', s.groups.filter((g) => g.focusedStrip).length === 1);
}

async function judgeAllThemes(gate: string, twoGroups: boolean, shotName: string): Promise<void> {
	const shown = await readColours(null);
	judgeReading(`${gate} as shown (data-theme=${shown.theme ?? 'none'})`, shown, twoGroups);
	for (const theme of ['light', 'dark'] as const) {
		const s = await readColours(theme);
		judge(`${gate} data-theme=${theme}`, `the reading was taken with data-theme=${theme}`, s.theme === theme, { theme: s.theme });
		judgeReading(`${gate} data-theme=${theme}`, s, twoGroups);
		fact(`${gate} data-theme=${theme}`, 'screenshot', { file: await shotIn(theme, `${shotName}-${theme}`) });
	}
	const back = await browser.execute(() => document.documentElement.getAttribute('data-theme'));
	judge(gate, 'the window’s data-theme is put back after the readings', back === shown.theme, { before: shown.theme, after: back });
}

// --- the run -------------------------------------------------------------------------------------

describe('Issue #969 gate: the selected tab has the body’s ground, the unselected tabs one step darker (light / dark, one group and two side by side)', function () {
	this.timeout(300_000);
	let oneGroupReady = false;
	let twoGroupsReady = false;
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

	it('S: two files in one group (click, then Command + click)', async () => {
		await clickRow(uriOf('alpha.md'));
		const a = await waitForGroups((gs) => shows(gs[0], 'alpha.md', 'The alpha file'), 20_000);
		judge('S', 'alpha.md opens (click)', a.met, { groups: a.gs });
		await clickRow(uriOf('beta.md'), { metaKey: true });
		const b = await waitForGroups((gs) => gs.length === 1 && gs[0]!.titles.length >= 2 && shows(gs[0], 'beta.md', 'The beta file'), 20_000);
		oneGroupReady = judge('S', 'one group with two tabs: alpha.md and beta.md (beta.md selected)', b.met && b.gs[0]!.titles.includes('alpha.md'), { groups: b.gs });
		await browser.pause(400);
	});

	it('T1–T5, G1–G2: one group, in the window’s theme and with light / dark set', async () => {
		if (!oneGroupReady) throw new Error('the one-group state was not reached');
		await judgeAllThemes('one group', false, 'issue969-one-group');
	});

	it('S: two groups side by side (Option + click opens gamma.md to the side, Command + click adds delta.md there)', async () => {
		if (!oneGroupReady) throw new Error('the one-group state was not reached');
		await clickRow(uriOf('gamma.md'), { altKey: true });
		const g = await waitForGroups((gs) => gs.length === 2 && shows(gs[1], 'gamma.md', 'The gamma file'), 20_000);
		judge('S', 'gamma.md opens to the side: a second group', g.met, { groups: g.gs });
		await clickRow(uriOf('delta.md'), { metaKey: true });
		const d = await waitForGroups((gs) => gs.length === 2 && gs[1]!.titles.length >= 2 && shows(gs[1], 'delta.md', 'The delta file'), 20_000);
		judge('S', 'the second group has two tabs: gamma.md and delta.md (delta.md selected)', d.met && d.gs[1]!.titles.includes('gamma.md'), { groups: d.gs });
		const row = await browser.execute(() => !!document.querySelector('[data-testid="main-area"] [data-testid="split"][data-direction="row"]'));
		const sideBySide = d.gs.length === 2 && d.gs[1]!.left > d.gs[0]!.left;
		judge('S', 'the two groups are side by side (a row split; the second right of the first)', row && sideBySide, { row, lefts: d.gs.map((x) => x.left) });
		judge('S', 'the first group still has its two tabs', (d.gs[0]?.titles.length ?? 0) >= 2, { groups: d.gs });
		twoGroupsReady = d.met && row && sideBySide && (d.gs[0]?.titles.length ?? 0) >= 2;
		await browser.pause(400);
	});

	it('T1–T5, G1–G3: two groups side by side, in the window’s theme and with light / dark set', async () => {
		if (!twoGroupsReady) throw new Error('the two-group state was not reached');
		await judgeAllThemes('two groups', true, 'issue969-two-groups');
	});

	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`issue969 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
