import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import { decodePng, invokeFromPage, parseColor, pixelAt, pixelDistance, report, shot, waitForAppMounted } from '../gate-helpers';

/**
 * Issue #979 (要件94 の試用) — 2 周目: 由谷の決定(2026-12-09 21:52, 案B: a card per root; the open / folded mark a
 * chevron that turns down when open; pressing the band folds the card to its band) checked on the live Agents
 * window of a webdriver build on a real screen, by WebKit's own `getComputedStyle` and layout boxes (the jsdom test
 * `AgentsWindowView.issue979.style.wiring.test.ts` resolves the same from the sources).
 *
 * The app, its throwaway home and the sessions are those of `run-gate-spec.sh req94s2b main` (req94s2b-fixtures.sh:
 * a fake `claude` in the home's ~/.local/bin listing sessions in product-vellis + its worktree, office, scratch and
 * one without a cwd); only this spec differs. The Agents window is opened the way req94-stage2b-gate.e2e.ts opens it
 * (Window ▸ Agents by AX when it is unchecked, then `agents_show_window`). The token values are read from probe
 * elements in the view (`color: var(--color-text-primary)` and so on), so each judgement compares computed values.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/issue979-report.jsonl`; `pass` true / false,
 * a line without `pass` is a fact), over This Mac's cards, in the theme the window has and with `<html data-theme>`
 * set to light and to dark in turn (put back afterwards):
 *   - K1  each card (`agents-root`): border 1px solid --color-border-strong on all four sides, --radius-md corners,
 *         background --color-bg-surface; the nearest painted ancestor (the window ground) is --color-bg-base and
 *         differs from the card; the card's left edge is right of the machine name's text start; consecutive cards
 *         have a vertical gap
 *   - K2  the band (`agents-root-heading`): background --color-accent-soft; open, a 1px solid --color-border-strong
 *         line below it (its bottom border, a box between it and the card, or the rows list's top border)
 *   - K3  the root name (the leading `name` of `agents-root-title`, split from the `(n …)` count by the text pieces):
 *         --text-md (13px), larger than every row text, weight 700 or more, --color-text-primary; the count weight
 *         under 600 and --color-text-secondary
 *   - K4  the chevron (`[data-testid="agents-root-chevron"]` in the band, else the band's ::before): a right glyph
 *         (› ❯ 〉 ⟩ ❭ ❱ > ＞ ﹥), a down glyph (⌄ ˅ ﹀) or a border shape on two adjacent sides, never ▸; open it points down
 *         (90° ± 1 after its rotation), its colour --color-text-muted or --color-text-secondary
 *   - K5  rows: each row's status text starts right of the band's content start; the last row of a card has no line
 *         below; the status weight is 500 or more and under 600 and its colour --color-text-secondary (3 周目 N1);
 *         the row text is --text-sm
 *   - K6  the machine heading is --text-lg (15px), 700 or more, larger than the root names
 *   - K7  the parent hint (when shown) keeps --color-text-muted
 *   - K8  (3 周目, reviewer F1: the bottom 32px of the window showed html/body's --color-bg-surface under the 100vh box)
 *         the document's canvas (html's background, or body's when html paints none) is --color-bg-base; every box
 *         between the view and the canvas paints --color-bg-base or nothing; the point (16, innerHeight - 1) that
 *         `elementFromPoint` finds paints --color-bg-base (the canvas when nothing above it paints); facts: innerHeight,
 *         innerWidth, documentElement.clientHeight, outerHeight, devicePixelRatio, the bottoms of the view / main /
 *         html / body. On every screenshot of the open window (as shown, light, dark): the pixels at x = 16 CSS px on
 *         the image's last row and 16 CSS px above it are --color-bg-base (channel distance ≤ 6); facts: the image size
 *         against innerWidth / innerHeight, how many rows from the bottom are --color-bg-surface-like, the middle pixel
 *   - F   pressing the first card's band near its left end, on the root name and near its right end (the element
 *         `document.elementFromPoint` finds there must be in the band; it is pressed there) folds the card to its band
 *         (aria-expanded=false, no list, no rows, nothing else in the card, no line below the band, the chevron
 *         pointing right; the root name still --text-md, 700 or more, --color-text-primary and the count under 600,
 *         --color-text-secondary — 3 周目 N2) and pressing the same point again opens it (aria-expanded=true, the rows
 *         back, the chevron down)
 *   - screenshots of the window open in light and dark, and with the first card folded in light and dark
 *   - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Build and run (no screen lock; the terminal needs no Accessibility permission unless the AX press of
 * Window ▸ Agents is wanted — without it the gate notes it and uses the command):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate979
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate979 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh issue979
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`.) Runs only under that script (VELLIS_GATE_DEVICE=1);
 * self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const FX_HOME = process.env.VELLIS_GATE_REQ94S2B_HOME ?? '';
const REPORT = 'issue979-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';

const AGENTS_LABEL = 'agents';
const THIS_MAC = 'This Mac';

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

// --- AX: Window ▸ Agents (as in req94-stage2b-gate.e2e.ts) -----------------------------------------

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


// --- the computed styles and boxes ---------------------------------------------------------------

interface Edge {
	w: number;
	s: string;
	c: string;
}
interface Piece {
	text: string;
	size: number;
	weight: number;
	color: string;
}
interface Chevron {
	where: string;
	glyph: string;
	base: number | null;
	dir: number | null;
	transform: string;
	rotate: string;
	display: string;
	colors: string[];
}
interface CardFacts {
	title: string;
	parsed: boolean;
	expanded: string | null;
	rect: { left: number; top: number; right: number; bottom: number };
	border: Edge[];
	radius: string[];
	bg: string;
	ground: string | null;
	groundFrom: string | null;
	bandBg: string;
	bandBottoms: [string, Edge][];
	listTop: Edge | null;
	bandContentLeft: number;
	name: Piece[];
	count: Piece[];
	mixed: string[];
	chevron: Chevron | null;
	triangleInText: boolean;
	rows: { key: string | null; statusLeft: number; statusWeight: number; statusColor: string; nameSize: number; bottom: Edge; last: boolean }[];
	hasList: boolean;
	onlyBand: boolean;
	hint: { text: string; color: string } | null;
}
/** K8: what paints under and around the view (the document's canvas and the boxes above the view). */
interface CanvasFacts {
	htmlBg: string;
	bodyBg: string;
	/** The canvas colour: html's background, or body's when html paints none (CSS's background propagation). */
	canvas: string;
	canvasFrom: 'html' | 'body' | 'none';
	/** The boxes between the view and the canvas that paint a background: [label, colour]. */
	above: [string, string][];
	bottom: { x: number; y: number; hit: string | null; bg: string; from: string };
	innerWidth: number;
	innerHeight: number;
	clientHeight: number;
	outerHeight: number;
	dpr: number;
	viewBottom: number | null;
	mainBottom: number | null;
	htmlBottom: number;
	bodyBottom: number;
}
interface Reading {
	theme: string | null;
	tok: { primary: string; secondary: string; muted: string; borderStrong: string; bgBase: string; bgSurface: string; accentSoft: string; radiusMd: string; textSm: number; textMd: number; textLg: number };
	machine: { size: number; weight: number; textLeft: number } | null;
	cards: CardFacts[];
	canvas: CanvasFacts;
}

/**
 * Everything judged, read in the page. `setTheme`: when not null, `<html data-theme>` is set to it for the reading
 * and put back.
 */
async function readCards(setTheme: 'light' | 'dark' | null): Promise<Reading> {
	return browser.execute(
		(macName, theme) => {
			const html = document.documentElement;
			const before = html.getAttribute('data-theme');
			if (theme) html.setAttribute('data-theme', theme);
			try {
				const weight = (w: string): number => (w === 'bold' ? 700 : w === 'normal' ? 400 : Number(w));
				const px = (v: string): number => Number.parseFloat(v) || 0;
				const edgeOf = (cs: CSSStyleDeclaration, side: 'Top' | 'Right' | 'Bottom' | 'Left') => {
					const s = cs.getPropertyValue(`border-${side.toLowerCase()}-style`);
					const w = s === 'none' || s === 'hidden' ? 0 : px(cs.getPropertyValue(`border-${side.toLowerCase()}-width`));
					return { w, s, c: cs.getPropertyValue(`border-${side.toLowerCase()}-color`) };
				};
				const label = (e: Element) => `${e.tagName.toLowerCase()}${Array.from(e.classList).filter((c) => !c.startsWith('svelte-')).map((c) => `.${c}`).join('')}`;
				const view = document.querySelector('[data-testid="agents-window-view"]') ?? document.body;
				const probe = document.createElement('span');
				probe.textContent = 'probe';
				view.appendChild(probe);
				const read = (prop: string, value: string, out: string) => {
					probe.style.setProperty(prop, value);
					const v = getComputedStyle(probe).getPropertyValue(out);
					probe.style.removeProperty(prop);
					return v;
				};
				const tok = {
					primary: read('color', 'var(--color-text-primary)', 'color'),
					secondary: read('color', 'var(--color-text-secondary)', 'color'),
					muted: read('color', 'var(--color-text-muted)', 'color'),
					borderStrong: read('color', 'var(--color-border-strong)', 'color'),
					bgBase: read('background-color', 'var(--color-bg-base)', 'background-color'),
					bgSurface: read('background-color', 'var(--color-bg-surface)', 'background-color'),
					accentSoft: read('background-color', 'var(--color-accent-soft)', 'background-color'),
					radiusMd: read('border-top-left-radius', 'var(--radius-md)', 'border-top-left-radius'),
					textSm: px(read('font-size', 'var(--text-sm)', 'font-size')),
					textMd: px(read('font-size', 'var(--text-md)', 'font-size')),
					textLg: px(read('font-size', 'var(--text-lg)', 'font-size')),
				};
				probe.remove();
				const painted = (bg: string) => !!bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)';
				const htmlBg = getComputedStyle(html).backgroundColor;
				const bodyBg = getComputedStyle(document.body).backgroundColor;
				const canvasBg = painted(htmlBg) ? htmlBg : painted(bodyBg) ? bodyBg : '';
				const viewEl = document.querySelector('[data-testid="agents-window-view"]');
				const mainEl = document.querySelector('main.agents-window');
				const above: [string, string][] = [];
				for (let e = viewEl?.parentElement ?? null; e; e = e.parentElement) {
					const bg = getComputedStyle(e).backgroundColor;
					if (painted(bg)) above.push([label(e), bg]);
				}
				const bx = 16;
				const by = window.innerHeight - 1;
				const hit = document.elementFromPoint(bx, by);
				let bottomBg = canvasBg;
				let bottomFrom = 'the canvas';
				for (let e: Element | null = hit; e; e = e.parentElement) {
					const bg = getComputedStyle(e).backgroundColor;
					if (painted(bg)) {
						bottomBg = bg;
						bottomFrom = label(e);
						break;
					}
				}
				const canvas = {
					htmlBg,
					bodyBg,
					canvas: canvasBg,
					canvasFrom: (painted(htmlBg) ? 'html' : painted(bodyBg) ? 'body' : 'none') as 'html' | 'body' | 'none',
					above,
					bottom: { x: bx, y: by, hit: hit ? label(hit) : null, bg: bottomBg, from: bottomFrom },
					innerWidth: window.innerWidth,
					innerHeight: window.innerHeight,
					clientHeight: html.clientHeight,
					outerHeight: window.outerHeight,
					dpr: window.devicePixelRatio,
					viewBottom: viewEl ? viewEl.getBoundingClientRect().bottom : null,
					mainBottom: mainEl ? mainEl.getBoundingClientRect().bottom : null,
					htmlBottom: html.getBoundingClientRect().bottom,
					bodyBottom: document.body.getBoundingClientRect().bottom,
				};
				const mac = Array.from(document.querySelectorAll('[data-testid="agents-machine"]')).find((m) => m.getAttribute('data-machine') === macName) ?? null;
				const machineEl = mac?.querySelector('[data-testid="agents-machine-name"]') ?? null;
				let machine = null as { size: number; weight: number; textLeft: number } | null;
				if (machineEl) {
					const cs = getComputedStyle(machineEl);
					machine = { size: px(cs.fontSize), weight: weight(cs.fontWeight), textLeft: machineEl.getBoundingClientRect().left + px(cs.borderLeftWidth) + px(cs.paddingLeft) };
				}
				const RIGHT = ['›', '❯', '〉', '⟩', '❭', '❱', '>', '＞', '﹥'];
				const DOWN = ['⌄', '˅', '﹀'];
				const TRI = ['▸', '▶', '►', '▹', '▷', '▾', '▼'];
				const rotation = (cs: CSSStyleDeclaration): number => {
					let deg = 0;
					const tf = cs.transform;
					const m = /^matrix(3d)?\(([^)]*)\)$/.exec(tf);
					if (m) {
						const v = m[2]!.split(',').map((s) => Number(s.trim()));
						deg += (Math.atan2(v[1]!, v[0]!) * 180) / Math.PI;
					}
					const rot = cs.getPropertyValue('rotate').trim();
					if (rot && rot !== 'none') {
						const a = /(-?\d*\.?\d+)(deg|rad|turn|grad)\s*$/.exec(rot);
						const parts = rot.split(/\s+/);
						if (a && (parts.length === 1 || parts[0] === 'z' || parts.slice(0, 3).join(' ') === '0 0 1')) {
							const n = Number(a[1]);
							deg += a[2] === 'deg' ? n : a[2] === 'rad' ? (n * 180) / Math.PI : a[2] === 'turn' ? n * 360 : n * 0.9;
						} else return Number.NaN;
					}
					return deg;
				};
				const chevronOf = (btn: Element): Chevron | null => {
					const el = btn.querySelector('[data-testid="agents-root-chevron"]');
					const cs = el ? getComputedStyle(el) : getComputedStyle(btn, '::before');
					let glyph: string;
					let where: string;
					if (el) {
						glyph = (el.textContent ?? '').trim();
						where = 'agents-root-chevron';
					} else {
						const content = cs.content;
						if (!content || content === 'none' || content === 'normal') return null;
						const q = /^(['"])([\s\S]*)\1$/.exec(content);
						glyph = (q ? q[2]! : '').trim();
						where = `::before ${content}`;
					}
					const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).map((s) => [s.toLowerCase(), edgeOf(cs, s)] as const);
					const shown = sides.filter(([, e]) => e.w > 0);
					let base: number | null = null;
					let colors: string[];
					if (glyph !== '') {
						base = RIGHT.includes(glyph) ? 0 : DOWN.includes(glyph) ? 90 : null;
						colors = [cs.color];
					} else {
						const corner: Record<string, number> = { 'top,right': 315, 'right,bottom': 45, 'bottom,left': 135, 'top,left': 225 };
						const k = shown.map(([s]) => s).join(',');
						base = shown.length === 2 && k in corner ? corner[k]! : null;
						colors = shown.map(([, e]) => e.c);
					}
					const r = rotation(cs);
					return {
						where,
						glyph,
						base,
						dir: base === null || !Number.isFinite(r) ? null : (((base + r) % 360) + 360) % 360,
						transform: cs.transform,
						rotate: cs.getPropertyValue('rotate'),
						display: cs.display,
						colors,
					};
				};
				const collapse = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();
				const cards = mac ? Array.from(mac.querySelectorAll('[data-testid="agents-root"]')) : [];
				const facts = cards.map((card): CardFacts => {
					const cs = getComputedStyle(card);
					const r = card.getBoundingClientRect();
					let ground: string | null = null;
					let groundFrom: string | null = null;
					for (let e = card.parentElement; e && ground === null; e = e.parentElement) {
						const bg = getComputedStyle(e).backgroundColor;
						if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
							ground = bg;
							groundFrom = label(e);
						}
					}
					const btn = card.querySelector('[data-testid="agents-root-heading"]')!;
					const bcs = getComputedStyle(btn);
					const bottoms: [string, Edge][] = [];
					for (let e: Element | null = btn; e && e !== card; e = e.parentElement) bottoms.push([label(e), edgeOf(getComputedStyle(e), 'Bottom')]);
					const ul = card.querySelector('ul');
					const titleEl = card.querySelector('[data-testid="agents-root-title"]');
					const title = collapse(titleEl?.textContent ?? '');
					const m = /^(.*) \((\d+)(?: · (\d+) waiting)?\)$/.exec(title);
					const name: Piece[] = [];
					const count: Piece[] = [];
					const mixed: string[] = [];
					if (m && titleEl) {
						const nameLen = m[1]!.length;
						const countStart = nameLen + 1;
						const walker = document.createTreeWalker(titleEl, NodeFilter.SHOW_TEXT);
						let cursor = 0;
						for (let n = walker.nextNode(); n; n = walker.nextNode()) {
							const piece = collapse(n.textContent);
							if (piece === '') continue;
							const at = title.indexOf(piece, cursor);
							if (at < 0) {
								mixed.push(`stray: ${piece}`);
								continue;
							}
							const end = at + piece.length;
							cursor = end;
							const pcs = getComputedStyle(n.parentElement!);
							const p = { text: piece, size: px(pcs.fontSize), weight: weight(pcs.fontWeight), color: pcs.color };
							if (end <= nameLen) name.push(p);
							else if (at >= countStart) count.push(p);
							else mixed.push(piece);
						}
					}
					const hintEl = card.querySelector('[data-testid="agents-root-hint"]');
					const rows = Array.from(card.querySelectorAll('[data-testid^="agent-row-"]')).map((row, i, all) => {
						const status = row.querySelector('[data-testid^="agent-status-"]');
						const nameEl = row.querySelector('[data-testid^="agent-name-"]');
						const scs = status ? getComputedStyle(status) : null;
						return {
							key: row.getAttribute('data-testid'),
							statusLeft: status && scs ? status.getBoundingClientRect().left + px(scs.borderLeftWidth) + px(scs.paddingLeft) : Number.NaN,
							statusWeight: scs ? weight(scs.fontWeight) : Number.NaN,
							statusColor: scs ? scs.color : '',
							nameSize: nameEl ? px(getComputedStyle(nameEl).fontSize) : Number.NaN,
							bottom: edgeOf(getComputedStyle(row), 'Bottom'),
							last: i === all.length - 1,
						};
					});
					return {
						title,
						parsed: m !== null,
						expanded: btn.getAttribute('aria-expanded'),
						rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
						border: (['Top', 'Right', 'Bottom', 'Left'] as const).map((s) => edgeOf(cs, s)),
						radius: [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius],
						bg: cs.backgroundColor,
						ground,
						groundFrom,
						bandBg: bcs.backgroundColor,
						bandBottoms: bottoms,
						listTop: ul ? edgeOf(getComputedStyle(ul), 'Top') : null,
						bandContentLeft: btn.getBoundingClientRect().left + px(bcs.borderLeftWidth) + px(bcs.paddingLeft),
						name,
						count,
						mixed,
						chevron: chevronOf(btn),
						triangleInText: TRI.some((t) => (btn.textContent ?? '').includes(t)),
						rows,
						hasList: ul !== null,
						onlyBand: Array.from(card.children).every((c) => c.contains(btn)),
						hint: hintEl ? { text: collapse(hintEl.textContent), color: getComputedStyle(hintEl).color } : null,
					};
				});
				return { theme: html.getAttribute('data-theme'), tok, machine, cards: facts, canvas };
			} finally {
				if (theme) {
					if (before === null) html.removeAttribute('data-theme');
					else html.setAttribute('data-theme', before);
				}
			}
		},
		THIS_MAC,
		setTheme,
	) as Promise<Reading>;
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

/** Wait until This Mac shows cards and at least one row in an open card. */
async function waitForCards(timeout: number): Promise<{ met: boolean; reading: Reading }> {
	const start = Date.now();
	let reading = await readCards(null);
	while (!(reading.cards.length > 0 && reading.cards.some((c) => c.rows.length > 0) && reading.machine !== null)) {
		if (Date.now() - start > timeout) return { met: false, reading };
		await browser.pause(500);
		reading = await readCards(null);
	}
	return { met: true, reading };
}

/** Press This Mac's card `index` in its band at `where`: the element at that point (elementFromPoint) gets the click. */
async function pressBand(index: number, where: 'left end' | 'root name' | 'right end'): Promise<{ inside: boolean; hit: string | null; x: number; y: number }> {
	const r = await browser.execute(
		(macName, i, at) => {
			const mac = Array.from(document.querySelectorAll('[data-testid="agents-machine"]')).find((m) => m.getAttribute('data-machine') === macName);
			const card = mac?.querySelectorAll('[data-testid="agents-root"]')[i];
			const btn = card?.querySelector('[data-testid="agents-root-heading"]');
			if (!btn) return { inside: false, hit: null, x: -1, y: -1 };
			btn.scrollIntoView({ block: 'center' });
			const b = btn.getBoundingClientRect();
			const t = btn.querySelector('[data-testid="agents-root-title"]')?.getBoundingClientRect() ?? b;
			const y = b.top + b.height / 2;
			const x = at === 'left end' ? b.left + 3 : at === 'right end' ? b.right - 3 : t.left + Math.min(t.width / 2, 20);
			const hit = document.elementFromPoint(x, y);
			const inside = !!hit && btn.contains(hit);
			if (inside) hit!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window }));
			const name = hit ? `${hit.tagName.toLowerCase()}${hit.getAttribute('data-testid') ? `[${hit.getAttribute('data-testid')}]` : ''}${Array.from(hit.classList).filter((c) => !c.startsWith('svelte-')).map((c) => `.${c}`).join('')}` : null;
			return { inside, hit: name, x, y };
		},
		THIS_MAC,
		index,
		where,
	);
	await browser.pause(600); // the chevron's transition
	return r as { inside: boolean; hit: string | null; x: number; y: number };
}

/** Open (true) every folded card of This Mac; returns the indices it opened. */
async function openAll(): Promise<number[]> {
	return browser.execute((macName) => {
		const mac = Array.from(document.querySelectorAll('[data-testid="agents-machine"]')).find((m) => m.getAttribute('data-machine') === macName);
		const out: number[] = [];
		Array.from(mac?.querySelectorAll('[data-testid="agents-root-heading"]') ?? []).forEach((b, i) => {
			if (b.getAttribute('aria-expanded') === 'false') {
				(b as HTMLElement).click();
				out.push(i);
			}
		});
		return out;
	}, THIS_MAC);
}

// --- the judgements --------------------------------------------------------------------------------

const angleGap = (a: number, b: number) => {
	const d = Math.abs((((a - b) % 360) + 360) % 360);
	return Math.min(d, 360 - d);
};

function judgeReading(gate: string, s: Reading): void {
	const t = s.tok;
	const line = (e: Edge) => e.w === 1 && e.s === 'solid' && e.c === t.borderStrong;
	const open = s.cards.filter((c) => c.expanded === 'true');
	judge('K0', `${gate}: the tokens that tell the parts apart differ`, new Set([t.primary, t.secondary, t.muted]).size === 3 && t.bgBase !== t.bgSurface, { tok: t });
	judge('K1', `${gate}: every card has a 1px solid --color-border-strong border (${t.borderStrong}) on all four sides`, s.cards.length > 0 && s.cards.every((c) => c.border.every(line)), { cards: s.cards.map((c) => [c.title, c.border]) });
	judge('K1', `${gate}: every card has --radius-md (${t.radiusMd}) corners and a --color-bg-surface (${t.bgSurface}) background`, s.cards.every((c) => c.radius.every((r) => r === t.radiusMd) && c.bg === t.bgSurface), { cards: s.cards.map((c) => [c.title, c.radius, c.bg]) });
	judge('K1', `${gate}: the window ground behind the cards is --color-bg-base (${t.bgBase}), not the card's colour`, s.cards.every((c) => c.ground === t.bgBase && c.ground !== c.bg), { cards: s.cards.map((c) => [c.title, c.ground, c.groundFrom]) });
	judge('K1', `${gate}: every card's left edge is right of the machine name's text start`, s.machine !== null && s.cards.every((c) => c.rect.left > s.machine!.textLeft), { machineTextLeft: s.machine?.textLeft, cards: s.cards.map((c) => [c.title, c.rect.left]) });
	const gaps = s.cards.slice(1).map((c, i) => c.rect.top - s.cards[i]!.rect.bottom);
	judge('K1', `${gate}: consecutive cards have a vertical gap between them`, s.cards.length >= 2 && gaps.every((g) => g > 0), { gaps });
	judge('K2', `${gate}: every band's background is --color-accent-soft (${t.accentSoft})`, s.cards.every((c) => c.bandBg === t.accentSoft), { cards: s.cards.map((c) => [c.title, c.bandBg]) });
	judge('K2', `${gate}: every open band has a 1px solid --color-border-strong line below it`, open.length > 0 && open.every((c) => c.bandBottoms.some(([, e]) => line(e)) || (c.listTop !== null && line(c.listTop))), { cards: open.map((c) => [c.title, c.bandBottoms, c.listTop]) });
	const rowMax = Math.max(...open.flatMap((c) => c.rows.map((r) => r.nameSize)));
	judge('K3', `${gate}: every title reads "<name> (<n>[ · <k> waiting])" and no text piece runs across the name and the count`, s.cards.every((c) => c.parsed && c.mixed.length === 0 && c.name.length > 0 && c.count.length > 0), { cards: s.cards.map((c) => [c.title, c.mixed]) });
	judge('K3', `${gate}: every root name is --text-md (${t.textMd}px), larger than every row text (${rowMax}px), 700 or bolder, --color-text-primary (${t.primary})`, s.cards.every((c) => c.name.length > 0 && c.name.every((p) => p.size === t.textMd && p.size > rowMax && p.weight >= 700 && p.color === t.primary)), { cards: s.cards.map((c) => [c.title, c.name]) });
	judge('K3', `${gate}: every count is under 600 and --color-text-secondary (${t.secondary})`, s.cards.every((c) => c.count.length > 0 && c.count.every((p) => p.weight < 600 && p.color === t.secondary)), { cards: s.cards.map((c) => [c.title, c.count]) });
	judge('K4', `${gate}: every band has a chevron (not ▸) that points down while open, in --color-text-muted or --color-text-secondary`, s.cards.every((c) => !c.triangleInText && c.chevron !== null && c.chevron.base !== null && c.chevron.colors.length > 0 && c.chevron.colors.every((x) => x === t.muted || x === t.secondary) && (c.expanded !== 'true' || (c.chevron.dir !== null && angleGap(c.chevron.dir, 90) <= 1))), { muted: t.muted, secondary: t.secondary, cards: s.cards.map((c) => [c.title, c.expanded, c.chevron, c.triangleInText]) });
	judge('K5', `${gate}: every row's status text starts right of its band's content start`, open.every((c) => c.rows.length > 0 && c.rows.every((r) => r.statusLeft > c.bandContentLeft)), { cards: open.map((c) => [c.title, c.bandContentLeft, c.rows.map((r) => [r.key, r.statusLeft])]) });
	judge('K5', `${gate}: the last row of every open card has no line below it`, open.every((c) => c.rows.length > 0 && c.rows.at(-1)!.bottom.w === 0), { cards: open.map((c) => [c.title, c.rows.at(-1)?.bottom]) });
	judge('K5', `${gate}: every status text weighs 500 or more and under 600`, open.every((c) => c.rows.every((r) => r.statusWeight >= 500 && r.statusWeight < 600)), { cards: open.map((c) => [c.title, c.rows.map((r) => [r.key, r.statusWeight])]) });
	judge('K5', `${gate}: every status text is --color-text-secondary (${t.secondary})`, open.every((c) => c.rows.length > 0 && c.rows.every((r) => r.statusColor === t.secondary)), { cards: open.map((c) => [c.title, c.rows.map((r) => [r.key, r.statusColor])]) });
	judge('K5', `${gate}: every row text is --text-sm (${t.textSm}px)`, open.every((c) => c.rows.every((r) => r.nameSize === t.textSm)), { cards: open.map((c) => [c.title, c.rows.map((r) => [r.key, r.nameSize])]) });
	const nameMax = Math.max(...s.cards.flatMap((c) => c.name.map((p) => p.size)));
	judge('K6', `${gate}: the machine heading is --text-lg (${t.textLg}px), 700 or bolder, larger than the root names (${nameMax}px)`, s.machine !== null && s.machine.size === t.textLg && s.machine.weight >= 700 && s.machine.size > nameMax, { machine: s.machine });
	const hints = s.cards.filter((c) => c.hint !== null);
	if (hints.length > 0) judge('K7', `${gate}: every parent hint keeps --color-text-muted (${t.muted})`, hints.every((c) => c.hint!.color === t.muted), { hints: hints.map((c) => c.hint) });
	else fact('K7', `${gate}: no parent hint is shown (no two roots of This Mac share a name); the hint is judged by the jsdom test`, {});
	const cv = s.canvas;
	judge('K8', `${gate}: the document's canvas (html's background, or body's when html paints none) is --color-bg-base (${t.bgBase})`, cv.canvas === t.bgBase, { canvas: cv.canvas, from: cv.canvasFrom, htmlBg: cv.htmlBg, bodyBg: cv.bodyBg });
	judge('K8', `${gate}: every box between the view and the canvas paints --color-bg-base (${t.bgBase}) or nothing`, cv.above.every(([, bg]) => bg === t.bgBase), { above: cv.above });
	judge('K8', `${gate}: the bottom line of the viewport (elementFromPoint(${cv.bottom.x}, innerHeight - 1)) paints --color-bg-base (${t.bgBase})`, cv.bottom.bg === t.bgBase, { bottom: cv.bottom });
	fact('K8', `${gate}: the heights of the viewport and the boxes`, {
		innerWidth: cv.innerWidth,
		innerHeight: cv.innerHeight,
		clientHeight: cv.clientHeight,
		outerHeight: cv.outerHeight,
		dpr: cv.dpr,
		viewBottom: cv.viewBottom,
		mainBottom: cv.mainBottom,
		htmlBottom: cv.htmlBottom,
		bodyBottom: cv.bodyBottom,
		viewReachesInnerHeight: cv.viewBottom !== null && cv.viewBottom >= cv.innerHeight - 0.5,
	});
}

/**
 * K8 on a saved screenshot of the open window: the pixels at x = 16 CSS px on the image's last row and 16 CSS px above
 * it are the window ground (--color-bg-base; channel distance ≤ 6), whatever the viewport reports. Facts: the image
 * size against the viewport, the rows from the bottom that look like --color-bg-surface, the middle of the last row.
 */
function judgeShotBottom(gate: string, file: string, s: Reading): void {
	let bmp: ReturnType<typeof decodePng>;
	try {
		bmp = decodePng(file);
	} catch (e) {
		judge('K8', `${gate}: the screenshot ${file} can be read`, false, { error: String(e) });
		return;
	}
	const cv = s.canvas;
	const dpr = bmp.width / cv.innerWidth;
	const base = parseColor(s.tok.bgBase).slice(0, 3) as [number, number, number];
	const surface = parseColor(s.tok.bgSurface).slice(0, 3) as [number, number, number];
	const x = Math.min(bmp.width - 1, Math.round(16 * dpr));
	const rows = [bmp.height - 1, Math.max(0, bmp.height - 1 - Math.round(16 * dpr))];
	const px = rows.map((y) => ({ y, rgb: pixelAt(bmp, x, y), dBase: pixelDistance(pixelAt(bmp, x, y), base), dSurface: pixelDistance(pixelAt(bmp, x, y), surface) }));
	judge('K8', `${gate}: the screenshot's bottom pixels at x = 16 CSS px (the last row and 16 CSS px above it) are --color-bg-base (${s.tok.bgBase})`, px.every((p) => p.dBase <= 6), { file, x, base, surface, px });
	let surfaceRows = 0;
	for (let y = bmp.height - 1; y >= 0; y--) {
		const p = pixelAt(bmp, x, y);
		if (pixelDistance(p, surface) <= 6 && pixelDistance(p, base) > 6) surfaceRows++;
		else break;
	}
	const mid = pixelAt(bmp, Math.floor(bmp.width / 2), bmp.height - 1);
	fact('K8', `${gate}: the screenshot against the viewport`, {
		file,
		width: bmp.width,
		height: bmp.height,
		dprFromWidth: dpr,
		innerWidth: cv.innerWidth,
		innerHeight: cv.innerHeight,
		heightInCssPx: bmp.height / dpr,
		surfaceLikeRowsFromBottom: { devicePx: surfaceRows, cssPx: surfaceRows / dpr },
		lastRowMiddle: mid,
	});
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

// --- the run -------------------------------------------------------------------------------------

describe('Issue #979 gate (案B): the Agents window draws a card per root, with a chevron band that folds it', function () {
	this.timeout(300_000);
	let opened = false;
	let reopened: number[] = [];
	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		fact('setup', 'the app is up with the req94s2b fixtures', { variant: VARIANT, home: FX_HOME, pid: appPid() });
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

	it('K1–K7: the cards, bands, names, counts, chevrons and rows, in the window’s theme and with light / dark set', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		const first = await waitForCards(45_000);
		judge('G0', 'This Mac shows cards and the rows of an open card within 45 s', first.met, { reading: first.reading });
		if (!first.met) return;
		reopened = await openAll();
		if (reopened.length > 0) {
			fact('G0', 'cards folded at the start (a home reused from an earlier run) were opened first; they are folded again at the end', { reopened });
			await browser.pause(600);
		}
		const shown = await readCards(null);
		fact('G0', 'the reading as the window has it', { reading: shown });
		judgeReading(`as shown (data-theme=${shown.theme ?? 'none'})`, shown);
		const shownFile = await shot('issue979-cards-as-shown');
		fact('G0', 'screenshot of the Agents window as shown', { file: shownFile });
		judgeShotBottom(`as shown (data-theme=${shown.theme ?? 'none'})`, shownFile, shown);
		for (const theme of ['light', 'dark'] as const) {
			const s = await readCards(theme);
			fact('G0', `the reading with <html data-theme="${theme}">`, { reading: s });
			judgeReading(`data-theme=${theme}`, s);
			const file = await shotIn(theme, `issue979-cards-open-${theme}`);
			fact('G0', `screenshot of the Agents window, open, data-theme=${theme}`, { file });
			judgeShotBottom(`data-theme=${theme}`, file, s);
		}
		const back = await browser.execute(() => document.documentElement.getAttribute('data-theme'));
		judge('G0', 'the window’s data-theme is put back after the readings', back === shown.theme, { before: shown.theme, after: back });
	});

	it('F: pressing the band anywhere folds the first card to its band; pressing again opens it', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		const start = await readCards(null);
		const card0 = start.cards[0];
		if (!judge('F', 'This Mac has a first card, open, with rows', !!card0 && card0.expanded === 'true' && card0.rows.length > 0, { card: card0 })) return;
		const rowsOpen = card0!.rows.length;
		let shotTaken = false;
		for (const where of ['left end', 'root name', 'right end'] as const) {
			const p1 = await pressBand(0, where);
			judge('F', `the point at the band's ${where} is inside the band (elementFromPoint)`, p1.inside, { press: p1 });
			const fr = await readCards(null);
			const f = fr.cards[0];
			judge(
				'F',
				`pressed at the ${where}: the card folds to its band (aria-expanded=false, no list, no rows, nothing else in the card, no line below the band)`,
				!!f && f.expanded === 'false' && !f.hasList && f.rows.length === 0 && f.onlyBand && f.bandBottoms.every(([, e]) => e.w === 0),
				{ press: p1, card: f },
			);
			judge('F', `pressed at the ${where}: the chevron points right while folded`, !!f?.chevron && f.chevron.dir !== null && angleGap(f.chevron.dir, 0) <= 1, { chevron: f?.chevron });
			judge('F', `pressed at the ${where}: the folded card keeps its title (${card0!.title})`, f?.title === card0!.title, { title: f?.title });
			judge(
				'F',
				`pressed at the ${where}: folded, the root name is still --text-md (${fr.tok.textMd}px), 700 or bolder, --color-text-primary and the count under 600, --color-text-secondary`,
				!!f && f.mixed.length === 0 && f.name.length > 0 && f.count.length > 0 && f.name.every((p) => p.size === fr.tok.textMd && p.weight >= 700 && p.color === fr.tok.primary) && f.count.every((p) => p.weight < 600 && p.color === fr.tok.secondary),
				{ name: f?.name, count: f?.count, mixed: f?.mixed, tok: { textMd: fr.tok.textMd, primary: fr.tok.primary, secondary: fr.tok.secondary } },
			);
			if (!shotTaken && f?.expanded === 'false') {
				for (const theme of ['light', 'dark'] as const) fact('F', `screenshot with the first card folded, data-theme=${theme}`, { file: await shotIn(theme, `issue979-cards-folded-${theme}`) });
				shotTaken = true;
			}
			const p2 = await pressBand(0, where);
			const o = (await readCards(null)).cards[0];
			judge(
				'F',
				`pressed at the ${where} again: the card opens (aria-expanded=true, its rows back, the chevron down)`,
				p2.inside && !!o && o.expanded === 'true' && o.rows.length === rowsOpen && !!o.chevron && o.chevron.dir !== null && angleGap(o.chevron.dir, 90) <= 1,
				{ press: p2, card: o },
			);
		}
	});

	it('teardown: the cards that were folded at the start are folded again', async () => {
		if (!opened || reopened.length === 0) return;
		for (const i of reopened) await pressBand(i, 'right end');
		const s = await readCards(null);
		fact('teardown', 'the cards folded again', { reopened, expanded: s.cards.map((c) => [c.title, c.expanded]) });
	});

	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`issue979 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
