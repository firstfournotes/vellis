import { browser } from '@wdio/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	clickExplorerRow,
	emitMenu,
	installGateRecorder,
	mdFaceText,
	report,
	restoreGateRecorder,
	waitForAppMounted,
	waitForExplorerRow,
} from '../gate-helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Requirement #97 (line numbers on plain text and on Markdown Raw Source) — the gate against the live webview
 * (docs/requirements/req-97.md 契約 1〜4, AC-97-1・3・4・5). It judges what jsdom cannot: real line wrapping
 * (AC-97-4) and computed styles (AC-97-5); the rest of the criteria is judged by
 * src/components/Viewer.req97-line-numbers.wiring.test.ts (vitest).
 *
 * Webdriver only: the DOM and computed styles are read through `browser.execute`, View ▸ Raw Source is the
 * menu's own event (`menu_raw_source`, emitted to this window). No real keys, no AX, no operator, and no
 * screenshot is judged by a person. Nothing is typed, so no file is written by the app.
 *
 * Fixtures are written by this spec into `tests/e2e/fixtures/start-root/req97-gate/` and removed in `after()`:
 *  - plain.txt / app.log / NOTES (no extension) / crlf.txt (CRLF) — plain text (no language)
 *  - code.ts — a code file (the baseline: it has the gutter today)
 *  - doc.md — Markdown with a ```ts fence (an embedded CodeMirror on the rendered face) and one long line
 *  - wrap.txt — plain text with one long line between two short ones
 *
 * What the gate judges (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req97-report.jsonl`,
 * default `<tmp>/vellis-gate-shots/`):
 *  - gate 1 (AC-97-1, 契約1; CRLF = AC-97-4): each plain text file opens into the CodeMirror face with one
 *    visible `.cm-gutters` holding a `.cm-lineNumbers` lane; the numbers shown (CodeMirror's hidden spacer
 *    element is not counted) are 1..N, N = the lines of the file; no `data-vellis-lang`
 *  - gate 2 (AC-97-1「今のまま」and the baseline of AC-97-5, 契約4): code.ts keeps its gutter (1..N) and
 *    `data-vellis-lang`; its `.cm-gutters` is transparent, has no right border and the colour of
 *    `--color-text-muted`
 *  - gate 3 (AC-97-3, 契約2): doc.md — no `.cm-gutters` on the rendered face (the embedded fence editor
 *    included); after `menu_raw_source` the Raw Source face has the gutter with 1..N; after `menu_raw_source`
 *    again the rendered face is back and there is no `.cm-gutters`
 *  - gate 4 (AC-97-5, 契約4): the computed style of `.cm-gutters` — background-color, border-right-style,
 *    border-right-width (and its colour when there is a border), color, padding-right — is the same on the
 *    Raw Source face as on the code face; the plain text face is the same as the code face too.
 *    padding-right is compared in em of the gutter's own font-size (the rule is `1em`); the px values and
 *    font sizes are in the report
 *  - gate 5 (AC-97-4, 契約3): a wrapped long line has exactly one number, on plain text (wrap.txt) and on
 *    Raw Source (doc.md). Premise judged first: the long line is at least twice as high as a single line.
 *    Then: the numbers are 1..N (no extra number for the continuation rows) and exactly one number element
 *    starts beside the long line
 *  - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Before requirement #97 is implemented the gate is red: gate 1, the Raw Source half of gate 3, gate 4 and
 * gate 5 fail because there is no `.cm-gutters` on those faces; gate 2 and the rendered-face halves of gate 3
 * pass (they pin what must not change).
 *
 * Not judged here (see the report of the test writer): the SSH read-only face (AC-97-2) and the raw-only face
 * of a Markdown file over the edit limit (AC-97-3) — both are judged in vitest; copy and print (AC-97-6・7) —
 * vitest.
 *
 * Run (builds the webdriver binary, starts tauri-webdriver on fixtures/start-root, runs this spec only):
 *   scripts/e2e.sh --spec tests/e2e/specs/req97-gate.e2e.ts
 * Not run on a device when written (2026-12-07): the red / green verdict belongs to the test runner.
 */

const fixtureBase = path.join(__dirname, '..', 'fixtures');
const startRoot = path.join(fixtureBase, 'start-root');
const gateDir = path.join(startRoot, 'req97-gate');
const REPORT = 'req97-report.jsonl';
const NUDGE_PREFIX = 'req97';

const uri = (p: string) => `file://${p}`;
const fileOf = (name: string) => path.join(gateDir, name);

// The faces' DOM (src/components/CodeEditor.svelte / MarkdownEditor.svelte / RawSourceEditor.svelte).
const FACE = 'article.viewer [data-testid="code-editor"]';
const MD_ROOT = 'article.viewer [data-testid="markdown-editor"]';
const PM = `${MD_ROOT} .ProseMirror`;
const RAW = 'article.viewer [data-testid="raw-source-editor"]';

// --- fixtures ----------------------------------------------------------------------------------

/** One long line: 1199 characters of short words, so it wraps to several rows at any window width. */
const LONG = 'word '.repeat(240).trim();

interface TextFixture {
	name: string;
	content: string;
}

const PLAIN: TextFixture[] = [
	{ name: 'plain.txt', content: ['req97 plain.txt first line', 'second line', '', 'fourth line after an empty one', 'fifth line', ''].join('\n') },
	// 13 numbers: the gutter also has to show two-digit numbers.
	{ name: 'app.log', content: `${Array.from({ length: 12 }, (_, i) => `2026-12-07T09:00:${String(i).padStart(2, '0')} INFO req97 app.log entry ${i + 1}`).join('\n')}\n` },
	// No extension, no final newline.
	{ name: 'NOTES', content: ['req97 NOTES first line', 'a file without an extension', 'and without a final newline'].join('\n') },
	// CRLF: `\r\n` is one line break (AC-97-4).
	{ name: 'crlf.txt', content: ['req97 crlf.txt first line', 'second line', 'third line', ''].join('\r\n') },
];

const CODE: TextFixture = {
	name: 'code.ts',
	content: ['// req97 code.ts first line', 'export function add(a: number, b: number): number {', '\treturn a + b;', '}', ''].join('\n'),
};

const WRAP_LINES = ['req97 wrap.txt short first line', LONG, 'short last line', ''];
const WRAP: TextFixture = { name: 'wrap.txt', content: WRAP_LINES.join('\n') };
/** Index (0-based) of the long line of wrap.txt, and of a short line to measure a single row with. */
const WRAP_LONG = 1;
const WRAP_SINGLE = 0;

const DOC_NAME = 'doc.md';
const DOC_MARKER = 'req97 doc.md intro paragraph.';
const DOC_LINES = ['# req97 doc', '', DOC_MARKER, '', '```ts', 'const a = 1;', '```', '', LONG, '', 'req97 doc.md tail paragraph.', ''];
const DOC = DOC_LINES.join('\n');
/** Index (0-based) of the long line of doc.md, and of a short paragraph line to measure a single row with. */
const DOC_LONG = 8;
const DOC_SINGLE = 10;

/** The lines of a file as the gutter counts them: split at `\r\n`, `\r` or `\n` (an empty last line counts). */
function linesOf(content: string): string[] {
	return content.split(/\r\n|\r|\n/);
}
function oneTo(n: number): string[] {
	return Array.from({ length: n }, (_, i) => String(i + 1));
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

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

// --- reading a face ----------------------------------------------------------------------------

interface GutterStyle {
	backgroundColor: string;
	borderRightWidth: string;
	borderRightStyle: string;
	borderRightColor: string;
	color: string;
	paddingRight: string;
	fontSize: string;
}

interface FaceFacts {
	/** A displayed element matches the face's selector. */
	found: boolean;
	lang: string | null;
	/** Number of `.cm-gutters` inside the face. */
	gutters: number;
	/** Class names of the gutter's lanes (`.cm-gutter`). */
	lanes: string[];
	gutterWidth: number;
	gutterHeight: number;
	/** The numbers shown, top to bottom. CodeMirror's spacer (`visibility: hidden`) is not counted. */
	numbers: string[];
	numberTops: number[];
	/** Computed colour of the first number shown. */
	numberColor: string | null;
	/** The drawn lines (`.cm-content .cm-line`): text, top, height. */
	lines: string[];
	lineTops: number[];
	lineHeights: number[];
	/** `.cm-content` has `cm-lineWrapping`. */
	wrapping: boolean;
	contentFontSize: string | null;
	style: GutterStyle | null;
	/** `--color-text-muted` as a computed colour. */
	muted: string;
}

/** Everything the gates need from one face (the first displayed element matching `selector`). */
async function readFace(selector: string): Promise<FaceFacts> {
	return browser.execute((sel) => {
		const round = (n: number) => Math.round(n * 100) / 100;
		const probe = document.createElement('span');
		probe.style.color = 'var(--color-text-muted)';
		document.body.appendChild(probe);
		const muted = getComputedStyle(probe).color;
		probe.remove();
		const face = Array.from(document.querySelectorAll<HTMLElement>(sel)).find((el) => el.getClientRects().length > 0) ?? null;
		if (!face) {
			return {
				found: false,
				lang: null,
				gutters: 0,
				lanes: [] as string[],
				gutterWidth: 0,
				gutterHeight: 0,
				numbers: [] as string[],
				numberTops: [] as number[],
				numberColor: null as string | null,
				lines: [] as string[],
				lineTops: [] as number[],
				lineHeights: [] as number[],
				wrapping: false,
				contentFontSize: null as string | null,
				style: null,
				muted,
			};
		}
		const gutterEls = Array.from(face.querySelectorAll<HTMLElement>('.cm-gutters'));
		const gutter = gutterEls[0] ?? null;
		const box = gutter ? gutter.getBoundingClientRect() : null;
		const shown = gutter
			? Array.from(gutter.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')).filter(
					(el) => getComputedStyle(el).visibility !== 'hidden',
				)
			: [];
		const lineEls = Array.from(face.querySelectorAll<HTMLElement>('.cm-content .cm-line'));
		const content = face.querySelector<HTMLElement>('.cm-content');
		const cs = gutter ? getComputedStyle(gutter) : null;
		return {
			found: true,
			lang: face.getAttribute('data-vellis-lang'),
			gutters: gutterEls.length,
			lanes: gutter ? Array.from(gutter.querySelectorAll<HTMLElement>('.cm-gutter')).map((l) => l.className) : [],
			gutterWidth: box ? round(box.width) : 0,
			gutterHeight: box ? round(box.height) : 0,
			numbers: shown.map((el) => (el.textContent ?? '').trim()),
			numberTops: shown.map((el) => round(el.getBoundingClientRect().top)),
			numberColor: shown[0] ? getComputedStyle(shown[0]).color : null,
			lines: lineEls.map((l) => l.textContent ?? ''),
			lineTops: lineEls.map((l) => round(l.getBoundingClientRect().top)),
			lineHeights: lineEls.map((l) => round(l.getBoundingClientRect().height)),
			wrapping: !!content && content.classList.contains('cm-lineWrapping'),
			contentFontSize: content ? getComputedStyle(content).fontSize : null,
			style: cs
				? {
						backgroundColor: cs.backgroundColor,
						borderRightWidth: cs.borderRightWidth,
						borderRightStyle: cs.borderRightStyle,
						borderRightColor: cs.borderRightColor,
						color: cs.color,
						paddingRight: cs.paddingRight,
						fontSize: cs.fontSize,
					}
				: null,
			muted,
		};
	}, selector);
}

/** The part of the facts worth a report line (the long line's text is left out). */
function brief(f: FaceFacts): Record<string, unknown> {
	return {
		found: f.found,
		lang: f.lang,
		gutters: f.gutters,
		lanes: f.lanes,
		gutter_width: f.gutterWidth,
		numbers: f.numbers,
		drawn_lines: f.lines.length,
		line_heights: f.lineHeights,
	};
}

/** The face shows a line-number gutter whose numbers are exactly 1..`n`, one per drawn line. */
function hasLineNumbers(f: FaceFacts, n: number): boolean {
	return (
		f.found &&
		f.gutters === 1 &&
		f.lanes.some((c) => /(^|\s)cm-lineNumbers(\s|$)/.test(c)) &&
		f.gutterWidth > 0 &&
		f.gutterHeight > 0 &&
		f.lines.length === n &&
		same(f.numbers, oneTo(n))
	);
}

/** What is on screen while a Markdown file is open. */
async function markdownFacts(): Promise<{ pm: boolean; raw: boolean; fenceEditors: number; guttersInFace: number; guttersShown: number }> {
	return browser.execute(
		(root, pm, raw) => {
			const displayed = (el: Element) => el.getClientRects().length > 0;
			return {
				pm: Array.from(document.querySelectorAll(pm)).some(displayed),
				raw: Array.from(document.querySelectorAll(`${raw} .cm-editor`)).some(displayed),
				// The fence of the rendered face is an embedded CodeMirror (`pre[data-lang] .cm-editor`).
				fenceEditors: Array.from(document.querySelectorAll(`${pm} pre .cm-editor`)).filter(displayed).length,
				// Every `.cm-gutters` inside the Markdown face (displayed or not) …
				guttersInFace: document.querySelectorAll(`${root} .cm-gutters`).length,
				// … and every displayed one in the viewer.
				guttersShown: Array.from(document.querySelectorAll('article.viewer .cm-gutters')).filter(displayed).length,
			};
		},
		MD_ROOT,
		PM,
		RAW,
	);
}

// --- driving -----------------------------------------------------------------------------------

/** Open a text file by its Explorer row and wait until the CodeMirror face draws its first line. */
async function openText(f: TextFixture): Promise<boolean> {
	const first = linesOf(f.content)[0] ?? '';
	try {
		await clickExplorerRow(uri(fileOf(f.name)));
		await browser.waitUntil(async () => (await readFace(FACE)).lines[0] === first, { timeout: 20_000 });
	} catch {
		return false;
	}
	// CodeMirror's measure pass (the gutter's heights follow the lines').
	await browser.pause(500);
	return true;
}

/** Open doc.md and wait until the rendered (ProseMirror) face shows it. */
async function openDoc(): Promise<boolean> {
	try {
		await clickExplorerRow(uri(fileOf(DOC_NAME)));
		await browser.waitUntil(async () => ((await mdFaceText()) ?? '').includes(DOC_MARKER), { timeout: 30_000 });
	} catch {
		return false;
	}
	await browser.pause(500);
	return true;
}

/** View ▸ Raw Source until the Raw Source face is (`on`) or is not on screen. False when it never got there. */
async function setRaw(on: boolean): Promise<boolean> {
	if ((await markdownFacts()).raw === on) return true;
	await emitMenu('menu_raw_source');
	const ok = await browser
		.waitUntil(async () => (await markdownFacts()).raw === on, { timeout: 10_000 })
		.then(
			() => true,
			() => false,
		);
	await browser.pause(500);
	return ok;
}

// --- the gates ---------------------------------------------------------------------------------

/** Facts kept for the comparisons of gate 4 and gate 5. */
let plainFace: FaceFacts | null = null;
let codeFace: FaceFacts | null = null;
let rawFace: FaceFacts | null = null;

/** Gate 1: plain text files have the line-number gutter. */
async function gatePlainText(): Promise<void> {
	for (const f of PLAIN) {
		const n = linesOf(f.content).length;
		const opened = await openText(f);
		const facts = await readFace(FACE);
		if (f.name === 'plain.txt') plainFace = facts;
		const crlf = f.content.includes('\r\n');
		judge(
			'1',
			`${f.name}: the plain text face has a line-number gutter (.cm-gutters with .cm-lineNumbers, displayed) and the numbers are 1..${n}, one per line of the file${crlf ? ' (CRLF: \\r\\n is one line break)' : ''}; no data-vellis-lang`,
			opened && hasLineNumbers(facts, n) && facts.lang === null,
			{ ac: crlf ? 'AC-97-1, AC-97-4' : 'AC-97-1', opened, lines_of_file: n, ...brief(facts) },
		);
	}
}

/** Gate 2: the code file keeps its gutter; its look is the baseline of contract 4. */
async function gateCodeBaseline(): Promise<void> {
	const n = linesOf(CODE.content).length;
	const opened = await openText(CODE);
	const facts = await readFace(FACE);
	codeFace = facts;
	judge('2', `${CODE.name}: the code face keeps its line-number gutter (1..${n}) and data-vellis-lang="typescript" (as before)`, opened && hasLineNumbers(facts, n) && facts.lang === 'typescript', {
		ac: 'AC-97-1',
		opened,
		lines_of_file: n,
		...brief(facts),
	});
	const s = facts.style;
	const transparent = !!s && (s.backgroundColor === 'transparent' || /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0\s*\)$/.test(s.backgroundColor));
	const noBorder = !!s && (s.borderRightStyle === 'none' || parseFloat(s.borderRightWidth) === 0);
	judge('2', `${CODE.name}: the code face's .cm-gutters is transparent, has no right border and the colour of --color-text-muted (契約4, as before)`, transparent && noBorder && !!s && s.color === facts.muted, {
		ac: 'AC-97-5 (baseline)',
		style: s,
		muted: facts.muted,
		number_color: facts.numberColor,
		content_font_size: facts.contentFontSize,
	});
}

/** Gate 3: Markdown — no gutter on the rendered face, a gutter in Raw Source, none again after leaving it. */
async function gateRawSource(): Promise<void> {
	const n = DOC_LINES.length;
	const opened = await openDoc();
	const before = await markdownFacts();
	judge('3', 'doc.md: the rendered face (with its embedded fence editor) is up and Raw Source is off — the premise of the next judgement', opened && before.pm && !before.raw && before.fenceEditors >= 1, {
		ac: 'AC-97-3',
		opened,
		...before,
	});
	judge('3', 'doc.md: the rendered face has no .cm-gutters (the fence editor included)', before.guttersInFace === 0 && before.guttersShown === 0, { ac: 'AC-97-3', ...before });

	const entered = await setRaw(true);
	const facts = await readFace(RAW);
	rawFace = facts;
	judge('3', 'doc.md: menu_raw_source brings the Raw Source face and it draws the source as it is on disk — the premise of the next judgement', entered && facts.found && facts.lines.join('\n') === DOC, {
		ac: 'AC-97-3',
		entered,
		found: facts.found,
		drawn_lines: facts.lines.length,
	});
	judge('3', `doc.md: the Raw Source face has a line-number gutter (.cm-gutters with .cm-lineNumbers, displayed) and the numbers are 1..${n}`, hasLineNumbers(facts, n), {
		ac: 'AC-97-3',
		lines_of_file: n,
		...brief(facts),
	});

	const left = await setRaw(false);
	const after = await markdownFacts();
	judge('3', 'doc.md: menu_raw_source again brings the rendered face back, and there is no .cm-gutters', left && after.pm && !after.raw && after.fenceEditors >= 1 && after.guttersInFace === 0 && after.guttersShown === 0, {
		ac: 'AC-97-3',
		left,
		...after,
	});
}

/** padding-right in em of the gutter's own font-size (the rule is `padding-right: 1em`). */
function paddingEm(s: GutterStyle): number {
	return parseFloat(s.paddingRight) / parseFloat(s.fontSize);
}
/** The properties of AC-97-5 (background, right border, text colour) and padding-right agree. */
function sameGutterLook(a: GutterStyle, b: GutterStyle): boolean {
	const border = parseFloat(a.borderRightWidth) > 0 && a.borderRightStyle !== 'none';
	return (
		a.backgroundColor === b.backgroundColor &&
		a.borderRightStyle === b.borderRightStyle &&
		a.borderRightWidth === b.borderRightWidth &&
		(!border || a.borderRightColor === b.borderRightColor) &&
		a.color === b.color &&
		Number.isFinite(paddingEm(a)) &&
		Math.abs(paddingEm(a) - paddingEm(b)) < 0.01
	);
}

/** Gate 4: the gutter looks the same on Raw Source (and on plain text) as on the code face. */
function gateGutterStyle(): void {
	const code = codeFace?.style ?? null;
	const raw = rawFace?.style ?? null;
	const plain = plainFace?.style ?? null;
	judge(
		'4',
		'the computed style of .cm-gutters on the Raw Source face equals the code face: background-color, border-right-style, border-right-width, color, padding-right (in em)',
		!!code && !!raw && sameGutterLook(code, raw),
		{
			ac: 'AC-97-5',
			code,
			raw,
			code_padding_em: code ? paddingEm(code) : null,
			raw_padding_em: raw ? paddingEm(raw) : null,
			note: raw ? undefined : 'no .cm-gutters on the Raw Source face (gate 3)',
		},
	);
	judge(
		'4',
		'the computed style of .cm-gutters on the plain text face equals the code face (契約4: the same look)',
		!!code && !!plain && sameGutterLook(code, plain),
		{
			ac: 'AC-97-5 (契約4)',
			code,
			plain,
			plain_padding_em: plain ? paddingEm(plain) : null,
			note: plain ? undefined : 'no .cm-gutters on the plain text face (gate 1)',
		},
	);
	fact('4', 'font sizes of the gutters and of the text (not judged; 契約4: the gutter scales with the text)', {
		code: { gutter: code?.fontSize ?? null, content: codeFace?.contentFontSize ?? null, number_color: codeFace?.numberColor ?? null },
		raw: { gutter: raw?.fontSize ?? null, content: rawFace?.contentFontSize ?? null, number_color: rawFace?.numberColor ?? null },
		plain: { gutter: plain?.fontSize ?? null, content: plainFace?.contentFontSize ?? null, number_color: plainFace?.numberColor ?? null },
	});
}

/**
 * A wrapped long line (index `long` of the drawn lines) has exactly one number. `single` is the index of a
 * short line whose height is one row.
 */
function judgeWrapped(what: string, f: FaceFacts, total: number, long: number, single: number): void {
	const row = f.lineHeights[single] ?? 0;
	const height = f.lineHeights[long] ?? 0;
	const top = f.lineTops[long] ?? 0;
	const wrapped = judge('5', `${what}: the long line is drawn over two rows or more (its height is at least twice a single line's) — the premise of the next judgement`, f.found && f.wrapping && row > 0 && height >= 2 * row, {
		ac: 'AC-97-4',
		found: f.found,
		wrapping: f.wrapping,
		single_line_height: row,
		long_line_height: height,
		rows: row > 0 ? Math.round(height / row) : null,
	});
	// A number "beside the long line" = a number element that starts within the long line's rows.
	const beside = f.numberTops.filter((t) => t >= top - row / 2 && t < top + height - row / 2);
	const number = String(long + 1);
	judge(
		'5',
		`${what}: the wrapped long line has exactly one number (${number}): the numbers are 1..${total} with no number for the continuation rows, and one number element starts beside the long line`,
		wrapped && hasLineNumbers(f, total) && f.numbers.filter((x) => x === number).length === 1 && beside.length === 1,
		{ ac: 'AC-97-4', lines_of_file: total, numbers: f.numbers, number_tops: f.numberTops, line_tops: f.lineTops, line_heights: f.lineHeights, beside_long_line: beside.length },
	);
}

/** Gate 5: wrapping does not add numbers — plain text and Raw Source. */
async function gateWrapping(): Promise<void> {
	const opened = await openText(WRAP);
	const facts = await readFace(FACE);
	if (!opened) fact('5', 'wrap.txt never showed on the face', { ...brief(facts) });
	judgeWrapped('wrap.txt (plain text)', facts, WRAP_LINES.length, WRAP_LONG, WRAP_SINGLE);
	// doc.md in Raw Source: the facts read in gate 3.
	const raw: FaceFacts = rawFace ?? (await readFace(RAW));
	judgeWrapped('doc.md (Raw Source)', raw, DOC_LINES.length, DOC_LONG, DOC_SINGLE);
}

// --- the run -----------------------------------------------------------------------------------

describe('Requirement #97 gate: line numbers on plain text and on Markdown Raw Source', function () {
	this.timeout(300_000);

	before(async () => {
		await waitForAppMounted();
		await installGateRecorder();
		await browser.setTimeout({ script: 60_000 });
		fs.rmSync(gateDir, { recursive: true, force: true });
		fs.mkdirSync(gateDir, { recursive: true });
		for (const f of [...PLAIN, CODE, WRAP]) fs.writeFileSync(fileOf(f.name), f.content);
		fs.writeFileSync(fileOf(DOC_NAME), DOC);
		await waitForExplorerRow(uri(gateDir), { timeout: 30_000, nudgeDir: startRoot, nudgePrefix: NUDGE_PREFIX });
		await clickExplorerRow(uri(gateDir));
		await waitForExplorerRow(uri(fileOf(DOC_NAME)), { timeout: 15_000 });
		fact('setup', 'the app is up with the fixtures', {
			dir: gateDir,
			files: fs.readdirSync(gateDir).sort(),
			innerWidth: await browser.execute(() => window.innerWidth),
			innerHeight: await browser.execute(() => window.innerHeight),
		});
	});

	afterEach(function () {
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
	});

	after(async () => {
		report(REPORT, { gate: 'teardown', fails });
		// Leave Raw Source off (a failed gate 3 may have stopped inside it).
		await setRaw(false).catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
		fs.rmSync(gateDir, { recursive: true, force: true });
		if (fs.existsSync(startRoot)) {
			for (const name of fs.readdirSync(startRoot)) {
				if (name.startsWith(`${NUDGE_PREFIX}-nudge-`)) fs.rmSync(path.join(startRoot, name), { force: true });
			}
		}
	});

	it('gate 1 (AC-97-1, AC-97-4): .txt / .log / a file without an extension / a CRLF file have the line-number gutter, 1..N, no data-vellis-lang', async () => {
		await gatePlainText();
	});

	it('gate 2 (AC-97-1 as before, baseline of AC-97-5): the code file keeps its gutter and the look of 契約4', async () => {
		await gateCodeBaseline();
	});

	it('gate 3 (AC-97-3): Markdown — no gutter on the rendered face, a gutter with 1..N in Raw Source, none again after leaving it', async () => {
		await gateRawSource();
	});

	it('gate 4 (AC-97-5): the computed style of .cm-gutters is the same on Raw Source (and plain text) as on the code face', () => {
		gateGutterStyle();
	});

	it('gate 5 (AC-97-4): a wrapped long line has exactly one number — plain text and Raw Source', async () => {
		await gateWrapping();
	});

	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`req97 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
