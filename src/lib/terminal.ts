/**
 * Built-in terminal (requirements.md #76) — the pure parts and the loader.
 *
 * xterm.js (6.0.0 and its addons, pinned in package.json) is loaded only when
 * a terminal is first opened (dynamic `import()`, 契約8), so nothing of it is
 * in the start-up bundle; this file imports its types only.
 *
 * Colours come from the theme tokens `--color-terminal-*` (契約10); there is
 * no colour literal here.
 */
import type { ITheme, Terminal as XtermTerminal } from '@xterm/xterm';
import type { FitAddon as XtermFitAddon } from '@xterm/addon-fit';
import type { SearchAddon as XtermSearchAddon } from '@xterm/addon-search';
import type { WebglAddon as XtermWebglAddon } from '@xterm/addon-webgl';
import type { Unicode11Addon as XtermUnicode11Addon } from '@xterm/addon-unicode11';

/** The constructors xterm.js and its addons provide. */
export interface XtermModules {
	Terminal: typeof XtermTerminal;
	FitAddon: typeof XtermFitAddon;
	SearchAddon: typeof XtermSearchAddon;
	WebglAddon: typeof XtermWebglAddon;
	Unicode11Addon: typeof XtermUnicode11Addon;
}

/**
 * Monospace stack (契約10): HackGen35 Console first, as in the iTerm2 profile.
 * It carries Japanese glyphs too; without it, Japanese falls back to the system.
 */
export const TERMINAL_FONT_FAMILY = '"HackGen35 Console", ui-monospace, "SF Mono", Menlo, monospace';
/** Base font size in px at zoom 1.0 (契約10). */
export const TERMINAL_FONT_SIZE = 14;
/** Lines kept above the screen (契約8・(m)). */
export const TERMINAL_SCROLLBACK = 10_000;
/**
 * xterm.js `minimumContrastRatio` (契約10・#939): coloured text too faint
 * against its background is darkened or lightened at render time to keep 4.5.
 * The ANSI palette itself is unchanged; applies to both light and dark
 * (iTerm2's Minimum Contrast).
 */
export const TERMINAL_MINIMUM_CONTRAST_RATIO = 4.5;
/** The start of the line written into the terminal when it cannot start (契約3). */
export const TERMINAL_START_FAILURE_PREFIX = 'Could not start a terminal: ';
/**
 * The terminal's answer to the colour-scheme query `CSI ? 996 n` (契約12 の 4・Issue #991):
 * always "dark" (`CSI ? 997 ; 1 n`), whatever Vellis's theme, as iTerm2 answers. tmux 3.8
 * then uses its dark-background colours, so its status bar is yellowgreen as in iTerm2.
 */
export const COLOR_SCHEME_DARK_REPORT = '\x1b[?997;1n';
const COLOR_SCHEME_QUERY_PARAM = 996;

/**
 * Hooks `CSI ? 996 n` into xterm.js and answers it with COLOR_SCHEME_DARK_REPORT. By default the
 * answer goes out through `term.input` (so onData, as xterm.js's own DSR answers); `answer`
 * replaces that, once per query (the caller may hold it until it can send). Any other `CSI ? … n`
 * falls through to xterm.js.
 */
export function attachColorSchemeReport(
	term: Pick<XtermTerminal, 'parser' | 'input'>,
	answer: () => void = () => term.input(COLOR_SCHEME_DARK_REPORT, false)
): { dispose(): void } {
	return term.parser.registerCsiHandler({ prefix: '?', final: 'n' }, (params) => {
		if (params.length !== 1 || params[0] !== COLOR_SCHEME_QUERY_PARAM) return false;
		answer();
		return true;
	});
}

/**
 * The font size for the body zoom (契約11): 14px × zoom, the zoom in percent
 * as the viewer keeps it (要件#36, 100 = 1.0).
 */
export function terminalFontSize(zoomPercent: number): number {
	return (TERMINAL_FONT_SIZE * zoomPercent) / 100;
}

/** Load xterm.js, its addons and its stylesheet. */
export async function loadXterm(): Promise<XtermModules> {
	const [xterm, fit, search, webgl, unicode11] = await Promise.all([
		import('@xterm/xterm'),
		import('@xterm/addon-fit'),
		import('@xterm/addon-search'),
		import('@xterm/addon-webgl'),
		import('@xterm/addon-unicode11'),
		import('@xterm/xterm/css/xterm.css')
	]);
	return {
		Terminal: xterm.Terminal,
		FitAddon: fit.FitAddon,
		SearchAddon: search.SearchAddon,
		WebglAddon: webgl.WebglAddon,
		Unicode11Addon: unicode11.Unicode11Addon
	};
}

/** xterm.js theme key → token name (without `--color-terminal-`). */
const THEME_TOKENS: Array<[keyof ITheme, string]> = [
	['background', 'background'],
	['foreground', 'foreground'],
	['cursor', 'cursor'],
	['cursorAccent', 'cursor-accent'],
	['selectionBackground', 'selection'],
	['black', 'black'],
	['red', 'red'],
	['green', 'green'],
	['yellow', 'yellow'],
	['blue', 'blue'],
	['magenta', 'magenta'],
	['cyan', 'cyan'],
	['white', 'white'],
	['brightBlack', 'bright-black'],
	['brightRed', 'bright-red'],
	['brightGreen', 'bright-green'],
	['brightYellow', 'bright-yellow'],
	['brightBlue', 'bright-blue'],
	['brightMagenta', 'bright-magenta'],
	['brightCyan', 'bright-cyan'],
	['brightWhite', 'bright-white']
];

/** The CSS custom properties the terminal reads. */
export const TERMINAL_TOKEN_NAMES = THEME_TOKENS.map(([, token]) => `--color-terminal-${token}`);

/**
 * The xterm.js theme from the tokens (契約10). `readVar` reads one custom
 * property (e.g. from `getComputedStyle(document.documentElement)`); empty
 * values are left out so xterm.js keeps its own default for them.
 */
export function terminalTheme(readVar: (name: string) => string): ITheme {
	const theme: Record<string, string> = {};
	for (const [key, token] of THEME_TOKENS) {
		const value = readVar(`--color-terminal-${token}`).trim();
		if (value) theme[key] = value;
	}
	return theme as ITheme;
}

/** A URL found in one line of terminal text (契約13・段階1). */
export interface TerminalUrlLink {
	/** Start column (0-based, in UTF-16 code units of the line). */
	start: number;
	/** The text of the link. */
	text: string;
	kind?: undefined;
}

/** A file path found in one line of terminal text (契約13・要件76 ステージ2). */
export interface TerminalPathLink {
	/** Start column (0-based, in UTF-16 code units of the line); inside the quotes when quoted. */
	start: number;
	/** The underlined text: the path and its `:line`, `:line:column` or `(line,column)`. */
	text: string;
	kind: 'path';
	/** The path alone, as written (`~` and relative paths are resolved by `resolveTerminalLink`). */
	path: string;
	/** 1-based. */
	line?: number;
	/** 1-based. */
	column?: number;
}

/** A link found in one line of terminal text. */
export type TerminalLink = TerminalUrlLink | TerminalPathLink;

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>`]+/g;
/** Any `scheme://…` or `file:…` word: nothing inside it is a path (AC-76-19). */
const OTHER_URI_PATTERN = /(?<![\w.+-])(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/|file:)\S*/g;
/** A run of characters a path may hold outside quotes. */
const PATH_TOKEN_PATTERN = /[^\s'"`<>()[\]{}:]+/g;
/** `:12`, `:12:3` or `(12,3)` right after a path. */
const LINE_SPEC_PATTERN = /^(?::(\d+)(?::(\d+))?|\((\d+),\s*(\d+)\))/;
/** The same at the end of a quoted path. */
const TRAILING_LINE_SPEC_PATTERN = /^(.+?)(?::(\d+)(?::(\d+))?|\((\d+),\s*(\d+)\))$/;
/** An extension on the last segment: a dot and a word with a letter. */
const EXTENSION_PATTERN = /\.[A-Za-z0-9_+-]*[A-Za-z][A-Za-z0-9_+-]*$/;

function urlLinks(line: string): TerminalUrlLink[] {
	const links: TerminalUrlLink[] = [];
	for (const match of line.matchAll(URL_PATTERN)) {
		let text = match[0];
		while (/[.,:;)\]'!?]$/.test(text)) {
			const last = text[text.length - 1];
			if (last === ')' && text.split('(').length > text.split(')').length - 1) break;
			text = text.slice(0, -1);
		}
		if (text.length > 'https://'.length) links.push({ start: match.index ?? 0, text });
	}
	return links;
}

/** `line` with the spans `[from, to)` blanked out (same length, so columns stay). */
function blank(line: string, from: number, to: number): string {
	return line.slice(0, from) + ' '.repeat(to - from) + line.slice(to);
}

function hasExtension(path: string): boolean {
	const name = path.slice(path.lastIndexOf('/') + 1);
	return EXTENSION_PATTERN.test(name);
}

/** Absolute, `~/`, `./` or `../`, with something after the prefix. */
function isAnchoredPath(path: string): boolean {
	return /^(?:\/|~\/|\.\.?\/)[^/]/.test(path);
}

function lineNumbers(m: RegExpMatchArray, from: number): { line?: number; column?: number } {
	const line = m[from] ?? m[from + 2];
	const column = m[from + 1] ?? m[from + 3];
	const out: { line?: number; column?: number } = {};
	if (line !== undefined) out.line = Number(line);
	if (column !== undefined) out.column = Number(column);
	return out;
}

function pathLink(start: number, text: string, path: string, numbers: { line?: number; column?: number }): TerminalPathLink {
	return { start, text, kind: 'path', path, ...numbers };
}

/**
 * Paths in quotes (`'…'`, `"…"`, `` `…` ``): a name with spaces counts when it
 * is anchored (`/`, `~/`, `./`, `../`) or has an extension. Returns the links
 * and the line with the taken quotes blanked out.
 */
function quotedPathLinks(line: string): { links: TerminalPathLink[]; rest: string } {
	const links: TerminalPathLink[] = [];
	let rest = line;
	let i = 0;
	while (i < line.length) {
		const quote = line[i];
		if (quote !== "'" && quote !== '"' && quote !== '`') {
			i += 1;
			continue;
		}
		const close = line.indexOf(quote, i + 1);
		if (close < 0) break;
		const content = line.slice(i + 1, close);
		const spec = TRAILING_LINE_SPEC_PATTERN.exec(content);
		const path = spec ? (spec[1] as string) : content;
		if (path.trim() === path && path !== '' && (isAnchoredPath(path) || hasExtension(path))) {
			links.push(pathLink(i + 1, content, path, spec ? lineNumbers(spec, 2) : {}));
			rest = blank(rest, i, close + 1);
			i = close + 1;
		} else {
			i += 1;
		}
	}
	return { links, rest };
}

/**
 * Claude Code's tool calls, `Read(package.json)` and `Update(main.rs:42)` (Issue #978 (B)): a
 * capitalised word, then in brackets only a name without `/` and with an extension, and
 * optionally `:line` or `:line:column`. The name is group 1, the line spec group 2.
 */
const TOOL_CALL_NAME_PATTERN = /(?<![\w.])[A-Z][A-Za-z0-9_]*\(([^\s()'"`<>/:]+)((?::\d+(?::\d+)?)?)\)/g;

/**
 * Names alone in the brackets of a tool call (`Read(package.json)`). Paths with a `/`
 * are left to `barePathLinks`. Returns the links and the line with the taken names
 * blanked out.
 */
function toolCallNameLinks(line: string): { links: TerminalPathLink[]; rest: string } {
	const links: TerminalPathLink[] = [];
	let rest = line;
	for (const match of line.matchAll(TOOL_CALL_NAME_PATTERN)) {
		const name = match[1] as string;
		if (!hasExtension(name)) continue;
		const spec = match[2] ?? '';
		const start = (match.index ?? 0) + match[0].indexOf('(') + 1;
		const numbers = spec ? lineNumbers(/^:(\d+)(?::(\d+))?$/.exec(spec) as RegExpMatchArray, 1) : {};
		links.push(pathLink(start, name + spec, name, numbers));
		rest = blank(rest, start, start + name.length + spec.length);
	}
	return { links, rest };
}

/** Paths outside quotes. `line` has URLs and the taken quotes blanked out. */
function barePathLinks(line: string): TerminalPathLink[] {
	const links: TerminalPathLink[] = [];
	for (const match of line.matchAll(PATH_TOKEN_PATTERN)) {
		const start = match.index ?? 0;
		const raw = match[0];
		const path = raw.replace(/[.,;!?]+$/, '');
		if (path === '') continue;
		// A line number only right after the path (not after stripped punctuation).
		const spec = path === raw ? LINE_SPEC_PATTERN.exec(line.slice(start + raw.length)) : null;
		const numbers = spec ? lineNumbers(spec, 1) : {};
		const ok = isAnchoredPath(path) || (hasExtension(path) && (path.includes('/') || spec !== null));
		if (!ok) continue;
		links.push(pathLink(start, path + (spec ? spec[0] : ''), path, numbers));
	}
	return links;
}

/**
 * Links in a line (契約13): `http://` and `https://` URLs (段階1) and file
 * paths (ステージ2).
 *
 * URLs: a trailing `.`, `,`, `:`, `;`, `)`, `]` is left out, as are
 * unbalanced closing brackets.
 *
 * Paths: absolute `/…`, `~/…`, `./…`, `../…`, and relative paths with a `/`
 * and an extension (`src/lib/a.ts`); a name without `/` only with a line
 * (`main.rs:42`, `a.ts(12,3)`), in quotes, or alone in the brackets of a
 * tool call (`Read(package.json)`, Issue #978). A trailing `:line`,
 * `:line:column` or `(line,column)` is part of the link; a trailing `.`, `,`,
 * `:`, `)`, `]` is not. In quotes, names with spaces count. Nothing inside a
 * URL or another `scheme:` word is a path, and words with neither `/` nor an
 * extension (`and/or`, `1/2`, `foo`) are not paths. Sorted by start.
 */
export function findTerminalLinks(line: string): TerminalLink[] {
	const urls = urlLinks(line);
	let masked = line;
	for (const match of line.matchAll(URL_PATTERN)) masked = blank(masked, match.index ?? 0, (match.index ?? 0) + match[0].length);
	for (const match of masked.matchAll(OTHER_URI_PATTERN)) masked = blank(masked, match.index ?? 0, (match.index ?? 0) + match[0].length);
	const quoted = quotedPathLinks(masked);
	const tools = toolCallNameLinks(quoted.rest);
	const links: TerminalLink[] = [...urls, ...quoted.links, ...tools.links, ...barePathLinks(tools.rest)];
	return links.sort((a, b) => a.start - b.start);
}

/** The cells of one xterm.js buffer line that `terminalLinkRange` reads. */
export interface TerminalBufferLine {
	readonly length: number;
	getCell(x: number): { getChars(): string; getWidth(): number } | undefined;
}

/**
 * The 1-based, inclusive cell range of a link found in `text` (the line's
 * `translateToString`), for xterm.js's link provider (Issue #978). xterm.js
 * counts cells, and a wide character (Japanese, emoji) takes two, so the
 * UTF-16 position of the link is mapped through the line's cells. Without
 * cells (or when they do not spell `text`), one character is one cell.
 */
export function terminalLinkRange(
	text: string,
	link: { start: number; text: string },
	cells?: TerminalBufferLine
): { start: number; end: number } {
	const plain = { start: link.start + 1, end: link.start + link.text.length };
	if (!cells || typeof cells.getCell !== 'function' || link.text.length === 0) return plain;
	const last = link.start + link.text.length - 1;
	/** Cell (0-based) and width of each UTF-16 unit of `text`, up to the link's last. */
	const cellAt: number[] = [];
	const widthAt: number[] = [];
	let spelled = '';
	for (let x = 0; x < cells.length && cellAt.length <= last; x++) {
		const cell = cells.getCell(x);
		if (!cell) break;
		const width = cell.getWidth();
		if (width === 0) continue; // the second half of a wide character
		const chars = cell.getChars() || ' ';
		spelled += chars;
		for (let i = 0; i < chars.length; i++) {
			cellAt.push(x);
			widthAt.push(width);
		}
	}
	if (cellAt.length <= last || spelled.slice(0, last + 1) !== text.slice(0, last + 1)) return plain;
	return { start: cellAt[link.start]! + 1, end: cellAt[last]! + widthAt[last]! };
}

/**
 * Paste `text` into the terminal (契約9 貼り付けの関数): xterm.js wraps it in
 * `ESC[200~` / `ESC[201~` when the program enabled bracketed paste and sends
 * it through `onData`, i.e. to `terminal_write`.
 */
export function pasteToTerminal(term: Pick<XtermTerminal, 'paste'>, text: string): void {
	term.paste(text);
}

/**
 * The keydown of the Command key itself (left or right, no other key), which
 * the terminal keeps from xterm.js (`attachCustomKeyEventHandler` → false).
 *
 * xterm.js 6.0's CompositionHelper ends a composition on every keydown that
 * is not 229 / Shift / Control / Option and sends the marked text at once; the
 * IME then commits the same text (`compositionend`) and xterm.js sends it a
 * second time. A Command keydown arrives in the middle of a composition when
 * Karabiner turns a left Command tap into 英数 (`to_if_alone`) but the tap
 * outlasts `to_if_held_down` (100 ms): Command down / up go out first, then
 * 英数 (seen with real keys, 2026-12-01). Command alone makes no data in
 * xterm.js, so leaving it out changes nothing else; Command + a key is a
 * keydown of that key and still goes through.
 */
export function isCommandKeyAlone(event: Pick<KeyboardEvent, 'type' | 'key'>): boolean {
	return event.type === 'keydown' && event.key === 'Meta';
}

/** The line shown when the shell exits with a non-zero code (契約7). */
export function exitLine(code: number): string {
	return `[Process exited with code ${code}]`;
}

// --- Files dropped onto the terminal (段階1 の追補・Issue #908) ---------------

/** Control characters: a backslash cannot carry them through the shell's line editor. */
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/;

/**
 * One dropped path written the way Terminal.app writes it: `[A-Za-z0-9_\-.,/:@%+]` and
 * everything from U+0080 up stay as they are, any other character gets a `\` in front.
 * A path holding a control character is quoted whole as `$'…'` instead (TAB → `\t`,
 * LF → `\n`, the others → `\xNN`, with `\` and `'` escaped), since a tab would start
 * completion and a newline would end the line.
 */
export function shellEscapePath(path: string): string {
	if (CONTROL_CHAR.test(path)) {
		const body = path.replace(/[\u0000-\u001f\u007f\\']/g, (c) => {
			if (c === '\t') return '\\t';
			if (c === '\n') return '\\n';
			if (c === '\\' || c === "'") return `\\${c}`;
			return `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`;
		});
		return `$'${body}'`;
	}
	return path.replace(/[^A-Za-z0-9_\-.,/:@%+\u0080-￿]/g, (c) => `\\${c}`);
}

/**
 * The text a drop puts into the terminal: the escaped paths separated by one space, with
 * one space after the last (as Terminal.app does). No line break, so nothing runs before
 * Return. Empty when there are no paths.
 */
export function droppedPathsText(paths: readonly string[]): string {
	return paths.length ? paths.map(shellEscapePath).join(' ') + ' ' : '';
}

/** The last component of a path, a trailing `/` (a folder) ignored. */
function baseName(path: string): string {
	const trimmed = path.replace(/\/+$/, '');
	return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

/**
 * Whether the drag pasteboard's paths belong to this drop: the set of the dropped files'
 * names equals the set of the paths' last components, both in NFC. The drag pasteboard
 * keeps the previous drag after it ends, so a mismatch means its paths are not this
 * drop's. False when either side is empty (nothing to put in).
 */
export function matchesDroppedNames(names: readonly string[], paths: readonly string[]): boolean {
	if (!names.length || !paths.length) return false;
	const dropped = new Set(names.map((name) => name.normalize('NFC')));
	const onPasteboard = new Set(paths.map((path) => baseName(path).normalize('NFC')));
	return dropped.size === onPasteboard.size && [...dropped].every((name) => onPasteboard.has(name));
}

// --- OSC 52: a program puts text on the clipboard (Issue #989) -----------------

/** A character that base64 does not use (the padding `=` aside). */
const NOT_BASE64_CHAR = /[^A-Za-z0-9+/]/;

/**
 * Whether `payload` is base64 as OSC 52 carries it: groups of four, the last group padded with
 * `=` or left short (two or three characters). Nothing else: no spaces, no `;`, no characters
 * after the padding. Checked by length and one scan for a stray character, never a backtracking
 * pattern, so a payload near xterm.js's limit (10,000,000 characters) is checked like a short one.
 */
function isOsc52Base64(payload: string): boolean {
	let padding = 0;
	while (padding < 2 && payload.charCodeAt(payload.length - 1 - padding) === 0x3d /* = */) padding++;
	const body = padding ? payload.slice(0, -padding) : payload;
	if (padding ? payload.length % 4 !== 0 : body.length % 4 === 1) return false;
	return !NOT_BASE64_CHAR.test(body);
}

/**
 * The text an OSC 52 write (`ESC ] 52 ; <sel> ; <base64> BEL|ST`) asks to put on the clipboard.
 * `data` is what xterm.js's `registerOscHandler(52, …)` hands over: everything after `52;`.
 * Every `<sel>` (empty, `c`, `p`, `s`, `0`–`7` …) means the one clipboard of the Mac.
 *
 * Null — do nothing — for a query (`?`, never answered), empty data (the clipboard is not
 * emptied), data that is not base64 or does not decode to UTF-8, and data without `;`.
 * Never throws. Line breaks and tabs come back as they were.
 */
export function decodeOsc52(data: string): string | null {
	const semicolon = data.indexOf(';');
	if (semicolon < 0) return null;
	const payload = data.slice(semicolon + 1);
	if (payload === '' || payload === '?') return null;
	try {
		if (!isOsc52Base64(payload)) return null;
		const binary = atob(payload);
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		// fatal: invalid UTF-8 is refused rather than filled with U+FFFD; ignoreBOM: a leading BOM stays.
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
	} catch {
		return null;
	}
}
