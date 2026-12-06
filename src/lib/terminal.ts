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

/** A link found in one line of terminal text. */
export interface TerminalLink {
	/** Start column (0-based, in UTF-16 code units of the line). */
	start: number;
	/** The text of the link. */
	text: string;
}

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>`]+/g;

/**
 * URLs in a line (契約13・段階1): only `http://` and `https://`. A trailing
 * `.`, `,`, `:`, `;`, `)`, `]` is left out, as are unbalanced closing
 * brackets.
 */
export function findTerminalLinks(line: string): TerminalLink[] {
	const links: TerminalLink[] = [];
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
