/**
 * Where a link in a terminal goes (要件76 契約13・ステージ2 の見直しの 3・4・7).
 *
 * Pure functions: no xterm.js, no Tauri. The terminal view finds the links
 * (`findTerminalLinks` in `./terminal`), and the page opens the plan these
 * return — a file in the same window by 要件92's rules, a path outside the
 * root in a new window as Go to Path does (要件60).
 */
import { normalizeSegments, parseUri, startsWithSegments, stripTrailingSlashes } from './go-to-path';

/** What to open: a path as written in the terminal, with an optional line and column (1-based). */
export interface TerminalLinkTarget {
	path: string;
	line?: number;
	column?: number;
}

/** What a link is resolved against. */
export interface TerminalLinkContext {
	/** The window's root (`file://` or `ssh://`). `ssh://` means an ssh terminal: paths are on that host. */
	rootUri: string;
	/**
	 * The folder relative paths start from, as an absolute path on the terminal's side: where a
	 * terminal started (the root or the Open in Terminal folder), or a tmux pane's
	 * `pane_current_path` when clicked (the root's path when it cannot be had). The caller decides.
	 */
	baseDir: string;
	/** Where `~` points on the terminal's side (the local home, or the remote one for ssh). `null` = unknown. */
	home: string | null;
}

/** What opening a terminal link does. */
export type TerminalLinkPlan =
	/** Under the root: the same window (a file by 要件92's rules, a folder shown in the tree). */
	| { kind: 'inside'; uri: string; line?: number; column?: number }
	/** Outside the root: a new window, with what Go to Path uses for it (要件60). */
	| { kind: 'outside'; uri: string; parentUri: string; name: string; line?: number; column?: number }
	/** No folder to resolve against (an ssh terminal's `~` with no remote home): "not found" as 要件60. */
	| { kind: 'not-found' };

function withLine<T extends object>(plan: T, target: TerminalLinkTarget): T & { line?: number; column?: number } {
	const out: T & { line?: number; column?: number } = { ...plan };
	if (target.line !== undefined) out.line = target.line;
	if (target.column !== undefined) out.column = target.column;
	return out;
}

/** The absolute path on the terminal's side, or null when `~` cannot be expanded. */
function absolutePath(path: string, ctx: TerminalLinkContext): string | null {
	if (path === '~' || path.startsWith('~/')) {
		if (ctx.home === null) return null;
		return `${ctx.home}/${path.slice(1)}`;
	}
	if (path.startsWith('/')) return path;
	return `${ctx.baseDir}/${path}`;
}

/**
 * Where a path link opens (AC-76-32). The URI has the root's scheme and
 * authority (an ssh terminal stays on its host) and the path as is (not
 * percent-encoded, as the app's URIs are). `.`, `..`, repeated and trailing
 * `/` are folded. Under the root is decided as Go to Path does — on segment
 * boundaries, exact first, then ignoring case — and the URI then uses the
 * root's spelling.
 */
export function resolveTerminalLink(target: TerminalLinkTarget, ctx: TerminalLinkContext): TerminalLinkPlan {
	const base = stripTrailingSlashes(ctx.rootUri);
	const root = parseUri(base);
	if (!root) return { kind: 'not-found' };
	const abs = absolutePath(target.path, ctx);
	if (abs === null) return { kind: 'not-found' };

	const segments = normalizeSegments(abs);
	const rootSegments = normalizeSegments(root.path);
	const authorityBase = `${root.scheme}://${root.authority}`;

	if (startsWithSegments(segments, rootSegments)) {
		const relative = segments.slice(rootSegments.length);
		const uri = relative.length === 0 ? (rootSegments.length === 0 ? `${authorityBase}/` : base) : `${base}/${relative.join('/')}`;
		return withLine({ kind: 'inside' as const, uri }, target);
	}
	const name = segments[segments.length - 1] as string;
	return withLine(
		{
			kind: 'outside' as const,
			uri: `${authorityBase}/${segments.join('/')}`,
			parentUri: `${authorityBase}/${segments.slice(0, -1).join('/')}`,
			name
		},
		target
	);
}

/** Where an OSC 8 hyperlink goes (AC-76-34). */
export type Osc8Target =
	/** `http(s)`: the default browser, as URL links (`openUrl`). */
	| { kind: 'browser'; url: string }
	/** A `file://` on this Mac: the path, for `resolveTerminalLink`. */
	| { kind: 'path'; path: string; line?: number; column?: number }
	/** Anything else: nothing happens. */
	| { kind: 'ignore' };

/**
 * Sort an OSC 8 hyperlink (要件76 ステージ2 の見直しの 7・(s2-a)). `http://`
 * and `https://` go to the browser. A `file://` whose host is empty,
 * `localhost` or `ctx.localHostName` (case ignored) is a path: percent-decoded,
 * with `#L12` or a trailing `:12` (`:12:3`) as the line; other fragments are
 * dropped. In an ssh terminal the same path is taken on the remote host — that
 * is `resolveTerminalLink`'s part. Other hosts and other schemes
 * (`javascript:`, `data:`, `vscode:` …) are ignored.
 */
export function classifyOsc8Link(uri: string, ctx: { localHostName: string }): Osc8Target {
	if (/^https?:\/\/[^\s]/i.test(uri)) return { kind: 'browser', url: uri };
	const file = /^file:\/\/([^/]*)(\/[^?#]*)?(?:\?[^#]*)?(?:#(.*))?$/i.exec(uri);
	if (!file) return { kind: 'ignore' };
	const host = (file[1] ?? '').toLowerCase();
	if (host !== '' && host !== 'localhost' && host !== ctx.localHostName.toLowerCase()) return { kind: 'ignore' };
	if (file[2] === undefined) return { kind: 'ignore' };
	let path: string;
	try {
		path = decodeURIComponent(file[2]);
	} catch {
		return { kind: 'ignore' };
	}
	const out: { kind: 'path'; path: string; line?: number; column?: number } = { kind: 'path', path };
	const trailing = /^(.+?):(\d+)(?::(\d+))?$/.exec(path);
	if (trailing) {
		out.path = trailing[1] as string;
		out.line = Number(trailing[2]);
		if (trailing[3] !== undefined) out.column = Number(trailing[3]);
	}
	const fragment = /^L(\d+)(?:C(\d+))?/.exec(file[3] ?? '');
	if (fragment) {
		out.line = Number(fragment[1]);
		if (fragment[2] !== undefined) out.column = Number(fragment[2]);
		else delete out.column;
	}
	return out;
}
