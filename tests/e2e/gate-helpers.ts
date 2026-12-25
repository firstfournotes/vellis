import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Shared helpers for the human-gate specs (`req69-code-highlight-gate.e2e.ts`,
 * `req70-symlink-gate.e2e.ts`, `req66-find-in-folder-gate.e2e.ts`,
 * `ssh-root-gates.e2e.ts`). Not a spec itself: the wdio glob only picks up
 * `*.e2e.ts`.
 *
 * Rules these helpers follow (tasks/lessons.md, 2026-09-26 / 2026-10-01 /
 * 2026-10-04):
 *  - native menus are not clicked; the same menu *event* (`menu_save`,
 *    `menu_go_to`, …) is emitted to this window through `plugin:event|emit`
 *  - `alert` / `confirm` / `prompt` are stubbed in the (already open) first
 *    window before anything is driven, so no dialog reaches the screen
 *  - IPC is observed at the fetch layer (`ipc://localhost/<cmd>`); commands that
 *    would open something outside this window can be blocked there
 */

export const SHOTS_DIR = process.env.VELLIS_GATE_SHOTS ?? path.join(os.tmpdir(), 'vellis-gate-shots');

export async function waitForAppMounted(): Promise<void> {
	await browser.waitUntil(
		async () =>
			browser.execute(() => location.href !== 'about:blank' && document.body.childElementCount > 0),
		{ timeout: 30_000, timeoutMsg: 'webview never navigated past about:blank' },
	);
}

interface GateRecord {
	ipc: string[];
	dialogs: string[];
	block: string[];
	/** Commands whose request args and response body are kept in `captured`. */
	capture: string[];
	captured: CapturedIpc[];
}

/** One IPC round trip of a command listed in `setIpcCapture`. */
export interface CapturedIpc {
	seq: number;
	cmd: string;
	/** Parsed JSON request body (null when the body was not JSON text). */
	args: unknown;
	/** `Tauri-Response` header was not `error`. */
	ok: boolean;
	/** Parsed JSON response body (the raw text when it is not JSON). */
	body: unknown;
	/**
	 * The answer has come and `ok` / `body` are final (set last). A command answering `()` keeps `body` null, so
	 * `body !== null` cannot tell it apart from "not answered yet"; `ok` alone is set before the body is read.
	 */
	done?: boolean;
}

/**
 * Stub the dialogs and wrap `fetch` so every IPC command is recorded (and the
 * ones listed in `block` answer an error without reaching Rust). Idempotent.
 */
export async function installGateRecorder(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as {
			__gate?: GateRecord & { originals: Record<string, unknown> };
		};
		if (w.__gate) return;
		const rec = {
			ipc: [] as string[],
			dialogs: [] as string[],
			block: [] as string[],
			capture: [] as string[],
			captured: [] as CapturedIpc[],
			originals: {
				alert: window.alert,
				confirm: window.confirm,
				prompt: window.prompt,
				fetch: window.fetch,
			} as Record<string, unknown>,
		};
		w.__gate = rec;
		window.alert = (m?: unknown) => {
			rec.dialogs.push(`alert:${String(m)}`);
		};
		window.confirm = (m?: string) => {
			rec.dialogs.push(`confirm:${String(m)}`);
			return false;
		};
		window.prompt = (m?: string) => {
			rec.dialogs.push(`prompt:${String(m)}`);
			return null;
		};
		const originalFetch = window.fetch;
		window.fetch = function (this: typeof window, input: RequestInfo | URL, init?: RequestInit) {
			const url =
				typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
			const prefix = 'ipc://localhost/';
			if (url.startsWith(prefix)) {
				const cmd = decodeURIComponent(url.slice(prefix.length).split('?')[0] ?? '');
				rec.ipc.push(cmd);
				const parse = (text: string): unknown => {
					try {
						return JSON.parse(text);
					} catch {
						return text;
					}
				};
				if (rec.block.includes(cmd)) {
					// A blocked command that is also captured keeps its request args
					// (`ok: false`, body = the stub's text), so a spec can read what
					// would have reached Rust without letting it through.
					if (rec.capture.includes(cmd)) {
						rec.captured.push({
							seq: rec.captured.length,
							cmd,
							args: typeof init?.body === 'string' ? parse(init.body) : null,
							ok: false,
							body: 'blocked by gate check',
							done: true,
						});
					}
					return Promise.resolve(
						new Response('blocked by gate check', {
							status: 400,
							headers: { 'Content-Type': 'text/plain', 'Tauri-Response': 'error' },
						}),
					);
				}
				if (rec.capture.includes(cmd)) {
					const entry: CapturedIpc = {
						seq: rec.captured.length,
						cmd,
						args: typeof init?.body === 'string' ? parse(init.body) : null,
						ok: false,
						body: null,
					};
					rec.captured.push(entry);
					return originalFetch.call(this, input, init).then(async (res) => {
						entry.ok = res.headers.get('Tauri-Response') !== 'error';
						entry.body = parse(await res.clone().text());
						entry.done = true;
						return res;
					});
				}
			}
			return originalFetch.call(this, input, init);
		} as typeof window.fetch;
	});
}

/** Keep request args + response body of these commands (see `readCapturedIpc`). */
export async function setIpcCapture(cmds: string[]): Promise<void> {
	await browser.execute((list) => {
		const r = (window as unknown as { __gate?: GateRecord }).__gate;
		if (!r) throw new Error('gate recorder is not installed');
		r.capture = list;
	}, cmds);
}

export async function readCapturedIpc(): Promise<CapturedIpc[]> {
	return browser.execute(() => {
		const r = (window as unknown as { __gate?: GateRecord }).__gate;
		if (!r) throw new Error('gate recorder is not installed');
		return JSON.parse(JSON.stringify(r.captured)) as CapturedIpc[];
	});
}

export async function clearCapturedIpc(): Promise<void> {
	await browser.execute(() => {
		const r = (window as unknown as { __gate?: GateRecord }).__gate;
		if (r) r.captured = [];
	});
}

export async function restoreGateRecorder(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate?: { originals: Record<string, unknown> } };
		const o = w.__gate?.originals;
		if (!o) return;
		window.alert = o.alert as typeof window.alert;
		window.confirm = o.confirm as typeof window.confirm;
		window.prompt = o.prompt as typeof window.prompt;
		window.fetch = o.fetch as typeof window.fetch;
	});
}

export async function readGateRecord(): Promise<Pick<GateRecord, 'ipc' | 'dialogs' | 'block'>> {
	return browser.execute(() => {
		const r = (window as unknown as { __gate?: GateRecord }).__gate;
		if (!r) throw new Error('gate recorder is not installed');
		return { ipc: [...r.ipc], dialogs: [...r.dialogs], block: [...r.block] };
	});
}

export async function setIpcBlock(cmds: string[]): Promise<void> {
	await browser.execute((list) => {
		const r = (window as unknown as { __gate?: GateRecord }).__gate;
		if (!r) throw new Error('gate recorder is not installed');
		r.block = list;
	}, cmds);
}

export async function clearIpcLog(): Promise<void> {
	await browser.execute(() => {
		const r = (window as unknown as { __gate?: GateRecord }).__gate;
		if (r) r.ipc = [];
	});
}

/**
 * The command `assertIpcInterceptionWorks` blocks and calls. It is not a
 * Tauri command: the wrapped `fetch` answers a blocked name with the stub's
 * `Tauri-Response: error` before `originalFetch` runs (see
 * `installGateRecorder`), so nothing is ever sent to Rust and the name does
 * not have to exist there. It must be a name the app never invokes: the
 * probe used to block `get_build_info`, and since `waitForAppMounted` returns
 * on the static shell of `src/app.html` (before SvelteKit mounts), the page's
 * first `get_build_info` — shared by the StatusBar and `featureFlags.init()`,
 * which runs once — could land inside the ~20–40 ms block window, get
 * `blocked by gate check`, and leave the requirement #84 flags on their
 * closed side for the rest of the session (the requirement #84 `legacy.ai`
 * gates then stayed shut; `menu_edit` is gone since requirement #74 2-5).
 * Requirement #84 approval 4 (2026-11-08).
 */
export const IPC_PROBE_COMMAND = '__gate_interception_probe';

/**
 * Prove the fetch-layer interception is live before relying on it: block
 * `IPC_PROBE_COMMAND` (a name the app never calls), call it, and expect the
 * stub's error back.
 */
export async function assertIpcInterceptionWorks(): Promise<void> {
	await setIpcBlock([IPC_PROBE_COMMAND]);
	const res = await browser.executeAsync<string, [string]>((probe, done) => {
		const internals = (window as unknown as {
			__TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
		}).__TAURI_INTERNALS__;
		internals.invoke(probe).then(
			() => done('reached-rust'),
			(e) => done(`rejected:${String(e)}`),
		);
	}, IPC_PROBE_COMMAND);
	await setIpcBlock([]);
	if (!res.includes('blocked by gate check')) {
		throw new Error(`IPC interception is not effective (${res}); refusing to drive further`);
	}
}

/** Outcome of one `__TAURI_INTERNALS__.invoke` made from the page (see `invokeFromPage`). */
export interface PageInvoke<T> {
	ok: boolean;
	value: T | null;
	error: string | null;
}

/**
 * Invoke a Tauri command from the page and bring back either its value or the
 * rejection text. Goes through the same `fetch` the recorder wraps, so blocks
 * and captures apply.
 */
export async function invokeFromPage<T>(cmd: string, args: Record<string, unknown> = {}): Promise<PageInvoke<T>> {
	return browser.executeAsync<PageInvoke<T>, [string, Record<string, unknown>]>((c, a, done) => {
		const internals = (window as unknown as {
			__TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
		}).__TAURI_INTERNALS__;
		internals.invoke(c, a).then(
			(v) => done({ ok: true, value: v as T, error: null }),
			(e) => done({ ok: false, value: null, error: String(e) }),
		);
	}, cmd, args);
}

/** `title` (= URI) of the Explorer row whose visible name is `name`, or null. */
export async function explorerRowUriByName(name: string): Promise<string | null> {
	return browser.execute(
		(n) =>
			Array.from(document.querySelectorAll<HTMLElement>('.explorer-item')).find(
				(r) => r.querySelector('.name')?.textContent === n,
			)?.title ?? null,
		name,
	);
}

/** Emit a menu event to this window, the same event the native menu item emits. */
export async function emitMenu(event: string): Promise<void> {
	const res = await browser.executeAsync<string, [string]>((ev, done) => {
		const internals = (window as unknown as {
			__TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
		}).__TAURI_INTERNALS__;
		internals.invoke('plugin:event|emit', { event: ev, payload: null }).then(
			() => done('ok'),
			(e) => done(String(e)),
		);
	}, event);
	if (res !== 'ok') throw new Error(`emit ${event} failed: ${res}`);
}

/**
 * Emit a Tauri event to this window with a payload (`emitMenu` sends null) —
 * for events the app listens to with a body, such as `update_available`.
 */
export async function emitEvent(event: string, payload: unknown): Promise<void> {
	const res = await browser.executeAsync<string, [string, unknown]>((ev, body, done) => {
		const internals = (window as unknown as {
			__TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
		}).__TAURI_INTERNALS__;
		internals.invoke('plugin:event|emit', { event: ev, payload: body }).then(
			() => done('ok'),
			(e) => done(String(e)),
		);
	}, event, payload);
	if (res !== 'ok') throw new Error(`emit ${event} failed: ${res}`);
}

/**
 * One CSS colour in a canonical form, `r,g,b,a` with the alpha rounded to 3
 * decimals, so a token's raw value (`rgba(15,18,30,.045)`, `#4256e8`) and a
 * computed value (`rgba(15, 18, 30, 0.045)`, `rgb(66, 86, 232)`) compare
 * equal. Returns null for anything that is not a colour literal (`none`,
 * `currentcolor`, a `var()`).
 */
export function colorKey(css: string): string | null {
	const s = css.trim().toLowerCase();
	const hex = /^#([0-9a-f]{3,8})$/.exec(s);
	if (hex) {
		const h = hex[1] ?? '';
		let r: number;
		let g: number;
		let b: number;
		let a = 1;
		if (h.length === 3 || h.length === 4) {
			r = parseInt((h[0] ?? '0').repeat(2), 16);
			g = parseInt((h[1] ?? '0').repeat(2), 16);
			b = parseInt((h[2] ?? '0').repeat(2), 16);
			if (h.length === 4) a = parseInt((h[3] ?? 'f').repeat(2), 16) / 255;
		} else if (h.length === 6 || h.length === 8) {
			r = parseInt(h.slice(0, 2), 16);
			g = parseInt(h.slice(2, 4), 16);
			b = parseInt(h.slice(4, 6), 16);
			if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
		} else {
			return null;
		}
		return `${r},${g},${b},${Math.round(a * 1000) / 1000}`;
	}
	const fn = /^rgba?\(([^)]+)\)$/.exec(s);
	if (fn) {
		const parts = (fn[1] ?? '')
			.split(/[,\s/]+/)
			.filter(Boolean)
			.map((p) => (p.endsWith('%') ? (Number(p.slice(0, -1)) / 100) * 255 : Number(p)));
		if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null;
		const a = parts.length >= 4 ? parts[3]! : 1;
		return `${Math.round(parts[0]!)},${Math.round(parts[1]!)},${Math.round(parts[2]!)},${Math.round(a * 1000) / 1000}`;
	}
	return null;
}

/** Every colour literal inside a CSS value (`box-shadow` carries several), as `colorKey`s. */
export function colorsIn(cssValue: string): string[] {
	const out: string[] = [];
	for (const m of cssValue.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g)) {
		const k = colorKey(m[0]);
		if (k !== null) out.push(k);
	}
	return out;
}

export async function explorerNames(): Promise<string[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll('.explorer-item .name')).map((el) => el.textContent ?? ''),
	);
}

export async function explorerHasRow(uri: string): Promise<boolean> {
	return browser.execute(
		(u) => Array.from(document.querySelectorAll<HTMLElement>('.explorer-item')).some((r) => r.title === u),
		uri,
	);
}

/**
 * Wait until the Explorer lists `uri`; with `nudgeDir`, touch-and-remove a file
 * there on each miss so the backend re-lists it (same startup-race cure as
 * release-smoke.e2e.ts).
 */
export async function waitForExplorerRow(
	uri: string,
	opts: { timeout: number; nudgeDir?: string; nudgePrefix?: string },
): Promise<void> {
	const deadline = Date.now() + opts.timeout;
	let attempt = 0;
	for (;;) {
		if (await explorerHasRow(uri)) return;
		if (Date.now() >= deadline) {
			throw new Error(`explorer never listed ${uri} (rows: ${JSON.stringify(await explorerNames())})`);
		}
		if (opts.nudgeDir) {
			const nudge = path.join(opts.nudgeDir, `${opts.nudgePrefix ?? 'gate'}-nudge-${attempt++}.tmp`);
			fs.writeFileSync(nudge, '');
			fs.rmSync(nudge, { force: true });
		}
		await browser.pause(1_000);
	}
}

/** Click the Explorer row whose `title` is `uri` with a real `MouseEvent`. */
export async function clickExplorerRow(
	uri: string,
	mods: { metaKey?: boolean; shiftKey?: boolean } = {},
): Promise<void> {
	await waitForExplorerRow(uri, { timeout: 15_000 });
	const ok = await browser.execute(
		(u, m) => {
			const row = Array.from(document.querySelectorAll<HTMLElement>('.explorer-item')).find(
				(r) => r.title === u,
			);
			if (!row) return false;
			row.dispatchEvent(
				new MouseEvent('click', {
					bubbles: true,
					cancelable: true,
					button: 0,
					detail: 1,
					metaKey: !!m.metaKey,
					shiftKey: !!m.shiftKey,
				}),
			);
			return true;
		},
		uri,
		mods,
	);
	if (!ok) throw new Error(`row ${uri} vanished before the click`);
}

/** Point the zoom router (requirement #63) at a region, as moving the mouse there would. */
export async function pointAtRegion(selector: string): Promise<void> {
	await browser.execute((sel) => {
		const el = document.querySelector(sel);
		if (!el) throw new Error(`no element for ${sel}`);
		el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, composed: true }));
	}, selector);
}

const ZOOM_KEYS = ['vellis.viewer-zoom', 'vellis.explorer-zoom'];

/** Saved zoom values, so a spec leaves the WebKit storage as it found it. */
export async function snapshotZoomStorage(): Promise<Record<string, string | null>> {
	return browser.execute((keys) => {
		const out: Record<string, string | null> = {};
		for (const k of keys) {
			try {
				out[k] = localStorage.getItem(k);
			} catch {
				out[k] = null;
			}
		}
		return out;
	}, ZOOM_KEYS);
}

export async function restoreZoomStorage(saved: Record<string, string | null>): Promise<void> {
	await browser.execute((s) => {
		for (const [k, v] of Object.entries(s)) {
			try {
				if (v === null) localStorage.removeItem(k);
				else localStorage.setItem(k, v);
			} catch {
				// storage unavailable: nothing was written either
			}
		}
	}, saved);
}

/**
 * Left / Right Sidebar of 要件92 (`aside.sidebar[data-side]`, `src/components/layout/Sidebar.svelte`). Since 要件95
 * (2026-12) the registry has the TMUX panel on the right, shown by default, so a fresh profile opens the Right
 * Sidebar too: the main area is narrower than the specs written before 要件95 assumed, and the two sidebars share
 * the width (`fitSideWidths`: both shown → the one resized last is squeezed to 200 to keep the main area at 400).
 * Specs that measure the main area or the Left Sidebar state their premise with these helpers.
 */
export type SidebarSide = 'left' | 'right';
export const SIDE_LAYOUT_STORAGE_KEY = 'vellis.side-layout'; // src/lib/layout/persist.ts

/** Whether the sidebar is open (rendered). */
export async function sidebarShown(side: SidebarSide): Promise<boolean> {
	return browser.execute((s) => document.querySelector(`aside.sidebar[data-side="${s}"]`) !== null, side);
}

/**
 * Open or close a sidebar the way the product does it: View ▸ Show Left / Right Sidebar (the menu toggles, so the
 * event is sent only when the state differs). Returns whether the state was changed, so the caller can put it
 * back in `after()`. The layout is one `localStorage` key (`SIDE_LAYOUT_STORAGE_KEY`): snapshot it with
 * `snapshotStorage([SIDE_LAYOUT_STORAGE_KEY])` and restore it as well, so the next spec starts as this one did.
 */
export async function setSidebarShown(side: SidebarSide, shown: boolean): Promise<boolean> {
	if ((await sidebarShown(side)) === shown) return false;
	await emitMenu(`menu_show_${side}_sidebar`); // menu.rs MENU_SHOW_{LEFT,RIGHT}_SIDEBAR_EVENT (要件92 契約21)
	await browser.waitUntil(async () => (await sidebarShown(side)) === shown, {
		timeout: 5_000,
		timeoutMsg: `View ▸ Show ${side === 'left' ? 'Left' : 'Right'} Sidebar did not ${shown ? 'open' : 'close'} the ${side} sidebar`,
	});
	return true;
}

/** Saved values of `keys`, so a spec leaves the WebKit storage as it found it (`restoreStorage` puts them back). */
export async function snapshotStorage(keys: string[]): Promise<Record<string, string | null>> {
	return browser.execute((ks) => {
		const out: Record<string, string | null> = {};
		for (const k of ks) {
			try {
				out[k] = localStorage.getItem(k);
			} catch {
				out[k] = null;
			}
		}
		return out;
	}, keys);
}

export async function restoreStorage(saved: Record<string, string | null>): Promise<void> {
	await browser.execute((s) => {
		for (const [k, v] of Object.entries(s)) {
			try {
				if (v === null) localStorage.removeItem(k);
				else localStorage.setItem(k, v);
			} catch {
				// storage unavailable: nothing was written either
			}
		}
	}, saved);
}

/** Full-window screenshot into SHOTS_DIR. Returns the file path. */
export async function shot(name: string): Promise<string> {
	fs.mkdirSync(SHOTS_DIR, { recursive: true });
	const file = path.join(SHOTS_DIR, `${name}.png`);
	await browser.saveScreenshot(file);
	return file;
}

interface CssRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/**
 * Crop `rect` (CSS px of the viewport) out of a full screenshot and enlarge it
 * `scale` times with `sips` (macOS). Skipped (returns null) where `sips` is not
 * available. The screenshot's device-pixel ratio is derived from its width.
 */
export async function zoomedShot(name: string, rect: CssRect, scale: number): Promise<string | null> {
	const full = await shot(`${name}--full`);
	const innerWidth = await browser.execute(() => window.innerWidth);
	try {
		const info = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', full], { encoding: 'utf8' });
		const pw = Number(/pixelWidth: (\d+)/.exec(info)?.[1]);
		const ph = Number(/pixelHeight: (\d+)/.exec(info)?.[1]);
		const dpr = pw / innerWidth;
		// sips treats a 0 offset as "centre the crop", so never pass 0.
		const x = Math.max(1, Math.round(rect.x * dpr));
		const y = Math.max(1, Math.round(rect.y * dpr));
		const w = Math.min(pw - x, Math.round(rect.width * dpr));
		const h = Math.min(ph - y, Math.round(rect.height * dpr));
		const out = path.join(SHOTS_DIR, `${name}.png`);
		execFileSync('sips', ['-c', String(h), String(w), '--cropOffset', String(y), String(x), full, '--out', out], {
			stdio: 'ignore',
		});
		execFileSync('sips', ['-z', String(h * scale), String(w * scale), out], { stdio: 'ignore' });
		fs.rmSync(full, { force: true });
		return out;
	} catch {
		return null;
	}
}

/** `rgb()` / `rgba()` / `#rrggbb` → [r, g, b, a]. */
export function parseColor(css: string): [number, number, number, number] {
	const hex = /^#([0-9a-f]{6})$/i.exec(css.trim());
	if (hex) {
		const n = parseInt(hex[1] ?? '0', 16);
		return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
	}
	const m = /rgba?\(([^)]+)\)/.exec(css);
	if (!m) throw new Error(`unparsable colour: ${css}`);
	const parts = (m[1] ?? '').split(/[,\s/]+/).filter(Boolean).map(Number);
	return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
}

function channel(c: number): number {
	const s = c / 255;
	return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.x relative luminance. */
export function luminance(css: string): number {
	const [r, g, b] = parseColor(css);
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2.x contrast ratio, rounded to 2 decimals. */
export function contrastRatio(a: string, b: string): number {
	const la = luminance(a);
	const lb = luminance(b);
	const [hi, lo] = la > lb ? [la, lb] : [lb, la];
	return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/**
 * A decoded screenshot: 8-bit samples, `channels` per pixel (1 = grey,
 * 2 = grey+alpha, 3 = RGB, 4 = RGBA), rows top-down, no padding.
 */
export interface Bitmap {
	width: number;
	height: number;
	channels: number;
	data: Buffer;
}

/**
 * Decode a PNG without any dependency beyond `node:zlib` (8-bit samples,
 * non-interlaced, no palette — what WebDriver screenshots are). Used where a
 * gate has to read pixels the DOM does not expose (a native `<input
 * type="range">` thumb, for instance).
 */
export function decodePng(file: string): Bitmap {
	const buf = fs.readFileSync(file);
	if (buf.subarray(0, 8).toString('latin1') !== '\x89PNG\r\n\x1a\n') throw new Error(`${file}: not a PNG`);
	let off = 8;
	let width = 0;
	let height = 0;
	let bitDepth = 0;
	let colorType = 0;
	let interlace = 0;
	const idat: Buffer[] = [];
	while (off + 8 <= buf.length) {
		const len = buf.readUInt32BE(off);
		const type = buf.subarray(off + 4, off + 8).toString('latin1');
		const data = buf.subarray(off + 8, off + 8 + len);
		if (type === 'IHDR') {
			width = data.readUInt32BE(0);
			height = data.readUInt32BE(4);
			bitDepth = data[8] ?? 0;
			colorType = data[9] ?? 0;
			interlace = data[12] ?? 0;
		} else if (type === 'IDAT') {
			idat.push(data);
		} else if (type === 'IEND') {
			break;
		}
		off += 12 + len;
	}
	const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[colorType];
	if (!channels || bitDepth !== 8 || interlace !== 0) {
		throw new Error(`${file}: unsupported PNG (colour type ${colorType}, depth ${bitDepth}, interlace ${interlace})`);
	}
	const raw = zlib.inflateSync(Buffer.concat(idat));
	const stride = width * channels;
	const out = Buffer.alloc(stride * height);
	let p = 0;
	for (let y = 0; y < height; y++) {
		const filter = raw[p++];
		const row = y * stride;
		const prev = row - stride;
		for (let i = 0; i < stride; i++) {
			const x = raw[p++] ?? 0;
			const a = i >= channels ? out[row + i - channels]! : 0;
			const b = y > 0 ? out[prev + i]! : 0;
			const c = y > 0 && i >= channels ? out[prev + i - channels]! : 0;
			let v: number;
			switch (filter) {
				case 0:
					v = x;
					break;
				case 1:
					v = x + a;
					break;
				case 2:
					v = x + b;
					break;
				case 3:
					v = x + ((a + b) >> 1);
					break;
				case 4: {
					const pp = a + b - c;
					const pa = Math.abs(pp - a);
					const pb = Math.abs(pp - b);
					const pc = Math.abs(pp - c);
					v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
					break;
				}
				default:
					throw new Error(`${file}: bad PNG filter ${filter} on row ${y}`);
			}
			out[row + i] = v & 255;
		}
	}
	return { width, height, channels, data: out };
}

/** `[r, g, b]` of the device pixel at (x, y); grey PNGs repeat the one sample. */
export function pixelAt(bmp: Bitmap, x: number, y: number): [number, number, number] {
	const i = (y * bmp.width + x) * bmp.channels;
	const d = bmp.data;
	if (bmp.channels >= 3) return [d[i]!, d[i + 1]!, d[i + 2]!];
	return [d[i]!, d[i]!, d[i]!];
}

/** Sum of the absolute channel differences of two pixels. */
export function pixelDistance(a: [number, number, number], b: [number, number, number]): number {
	return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

/**
 * Full-window screenshot decoded to pixels, with the device-pixel ratio the
 * screenshot has against the CSS viewport (`bitmap.width / innerWidth`).
 */
export async function shotBitmap(name: string): Promise<{ file: string; bmp: Bitmap; dpr: number }> {
	const file = await shot(name);
	const bmp = decodePng(file);
	const innerWidth = await browser.execute(() => window.innerWidth);
	return { file, bmp, dpr: bmp.width / innerWidth };
}

/** Append a line to `<SHOTS_DIR>/<file>` (JSON per line) and echo it. */
export function report(file: string, entry: Record<string, unknown>): void {
	fs.mkdirSync(SHOTS_DIR, { recursive: true });
	fs.appendFileSync(path.join(SHOTS_DIR, file), `${JSON.stringify(entry)}\n`);
	console.log(`[gate] ${JSON.stringify(entry)}`);
}

// --- Finder's "Move to Trash", without Finder -------------------------------

/**
 * AppleScriptObjC that calls `-[NSFileManager trashItemAtURL:resultingItemURL:error:]`
 * — the same call Finder's "Move to Trash" makes (on one volume it is a rename
 * into `~/.Trash`, which is what requirement #22 追補a / Issue #759 is about). No
 * `tell application "Finder"`, so no Automation permission is asked for. The
 * JavaScript (JXA) bridge crashes on this method's `NSURL **` out-parameter
 * (osascript exits 139 on `res[0]`), hence AppleScript with `(reference)`.
 *
 * Prints the path the item ended up at (Finder renames on a name clash inside
 * the Trash), or `ERR:<reason>`.
 */
const TRASH_ITEM_SCRIPT = [
	'use framework "Foundation"',
	'use scripting additions',
	'on run argv',
	"\tset fm to current application's NSFileManager's defaultManager()",
	"\tset theURL to current application's NSURL's fileURLWithPath:(item 1 of argv)",
	"\tset {ok, resultURL, err} to fm's trashItemAtURL:theURL resultingItemURL:(reference) |error|:(reference)",
	"\tif ok then return (resultURL's |path|()) as text",
	'\treturn "ERR:" & (err\'s localizedDescription() as text)',
	'end run',
];

/**
 * Move `target` (file or folder) to the Trash the way Finder does and return
 * the path it now has inside the Trash. The caller owns the cleanup: the Trash
 * is the real user's (`~/.Trash` of the process running wdio), so remove
 * exactly what was put there (`fs.renameSync` out of the Trash and delete, or
 * `fs.rmSync` on the returned path — both work by path; *listing* `~/.Trash`
 * is refused by TCC for a plain process).
 */
export function trashItem(target: string): string {
	const abs = path.resolve(target);
	if (!fs.existsSync(abs)) throw new Error(`trashItem: ${abs} does not exist`);
	const args = TRASH_ITEM_SCRIPT.flatMap((line) => ['-e', line]);
	const out = execFileSync('osascript', [...args, abs], { encoding: 'utf8', timeout: 30_000 }).trim();
	if (out.startsWith('ERR:') || out === '') throw new Error(`trashItem(${abs}) failed: ${out || '(no output)'}`);
	return out;
}

/** The user's Trash folder for the process running the spec (wdio keeps the real HOME). */
export function trashDir(): string {
	return path.join(os.homedir(), '.Trash');
}

// --- Tauri events observed from the page -------------------------------------

/** One event seen by the recorder installed by `installEventRecorder`. */
export interface RecordedEvent {
	seq: number;
	event: string;
	payload: unknown;
	/** `Date.now()` in the page (same clock as the spec process). */
	at: number;
}

interface EventRecord {
	events: RecordedEvent[];
	/** event name → listener id from `plugin:event|listen`. */
	ids: Record<string, number>;
}

/**
 * Listen to the named Tauri events from the page (the same
 * `plugin:event|listen` the app's own `listen()` uses, target `Any`) and keep
 * every delivery with its payload and time. The app's listeners are untouched;
 * this is a second, read-only subscriber. Idempotent per event name.
 */
export async function installEventRecorder(events: string[]): Promise<void> {
	const res = await browser.executeAsync<string, [string[]]>((names, done) => {
		const w = window as unknown as {
			__gateEvents?: EventRecord;
			__TAURI_INTERNALS__: {
				invoke: (cmd: string, args?: unknown) => Promise<unknown>;
				transformCallback: (cb: (payload: unknown) => void, once?: boolean) => number;
			};
		};
		const rec: EventRecord = w.__gateEvents ?? { events: [], ids: {} };
		w.__gateEvents = rec;
		const internals = w.__TAURI_INTERNALS__;
		const pending = names
			.filter((name) => !(name in rec.ids))
			.map((name) => {
				const handler = internals.transformCallback((e: unknown) => {
					const ev = e as { event?: string; payload?: unknown };
					rec.events.push({
						seq: rec.events.length,
						event: ev.event ?? name,
						payload: ev.payload ?? null,
						at: Date.now(),
					});
				});
				return internals
					.invoke('plugin:event|listen', { event: name, target: { kind: 'Any' }, handler })
					.then((id) => {
						rec.ids[name] = id as number;
					});
			});
		Promise.all(pending).then(
			() => done('ok'),
			(e) => done(String(e)),
		);
	}, events);
	if (res !== 'ok') throw new Error(`installEventRecorder failed: ${res}`);
}

/** Prove the event recorder sees deliveries: emit a probe event and expect it back. */
export async function assertEventRecorderWorks(): Promise<void> {
	const probe = 'gate-event-recorder-probe';
	await installEventRecorder([probe]);
	await emitMenu(probe);
	await browser.waitUntil(async () => (await readEventRecord()).some((e) => e.event === probe), {
		timeout: 5_000,
		timeoutMsg: 'the event recorder did not see its own probe event; refusing to drive further',
	});
	await clearEventRecord();
}

export async function readEventRecord(): Promise<RecordedEvent[]> {
	return browser.execute(() => {
		const r = (window as unknown as { __gateEvents?: EventRecord }).__gateEvents;
		return r ? (JSON.parse(JSON.stringify(r.events)) as RecordedEvent[]) : [];
	});
}

export async function clearEventRecord(): Promise<void> {
	await browser.execute(() => {
		const r = (window as unknown as { __gateEvents?: EventRecord }).__gateEvents;
		if (r) r.events = [];
	});
}

/** Unlisten everything the recorder registered and drop it. */
export async function removeEventRecorder(): Promise<void> {
	await browser.executeAsync<void, []>((done) => {
		const w = window as unknown as {
			__gateEvents?: EventRecord;
			__TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
			__TAURI_EVENT_PLUGIN_INTERNALS__?: { unregisterListener: (event: string, id: number) => void };
		};
		const r = w.__gateEvents;
		if (!r) {
			done();
			return;
		}
		delete w.__gateEvents;
		const calls = Object.entries(r.ids).map(([event, eventId]) => {
			try {
				w.__TAURI_EVENT_PLUGIN_INTERNALS__?.unregisterListener(event, eventId);
			} catch {
				// the id is unknown to the plugin internals: the unlisten below still runs
			}
			return w.__TAURI_INTERNALS__.invoke('plugin:event|unlisten', { event, eventId }).catch(() => undefined);
		});
		Promise.all(calls).then(() => done(), () => done());
	});
}

// ---------------------------------------------------------------------------------------
// The editing face of requirement #74 (2-5: the current editing is removed — a text / code
// file is a CodeMirror face from the moment it opens, a Markdown file a ProseMirror face;
// there is no Edit ▸ Edit, no Done Editing, no `<pre contenteditable>`). These helpers read
// and drive the face from the page the way the old `<pre>` helpers did. Typing goes through
// `document.execCommand('insertText')` on the focused `.cm-content`: CodeMirror reads the DOM
// mutation back into its state (the same route an IME takes). Confirmed on the device by the
// release.yml run 45354850519 (2026-11-24: req69 gate 2 typed into the face and saved).
// The ProseMirror helpers below (`mdFaceText` / `appendToMdFace` / `deleteMdFaceTail`) use the
// same route on the `.ProseMirror` root; ProseMirror's DOMObserver reads the mutation back into
// a transaction (the IME route as well). Not run on a device yet (2026-11-24).
// ---------------------------------------------------------------------------------------

/** The CodeMirror face of a text / code file (src/components/CodeEditor.svelte). */
export const FACE = 'article.viewer [data-testid="code-editor"]';
export const FACE_CONTENT = `${FACE} .cm-content`;
/** The ProseMirror face of a Markdown file (src/components/MarkdownEditor.svelte). */
export const MD_FACE = 'article.viewer [data-testid="markdown-editor"] .ProseMirror';
/** The unsaved badge of either face (requirement #74 契約3 (aj)). */
export const UNSAVED_BADGE = 'article.viewer [data-testid="unsaved-badge"]';

/** The lines CodeMirror has rendered (the viewport; every line for a small file). */
export async function faceLines(): Promise<string[] | null> {
	return browser.execute((sel) => {
		const content = document.querySelector(sel);
		if (!content) return null;
		return Array.from(content.querySelectorAll('.cm-line')).map((l) => l.textContent ?? '');
	}, FACE_CONTENT);
}

/** The face's text as rendered (`\n`-joined lines; a trailing newline shows as an empty last line). */
export async function faceText(): Promise<string | null> {
	const lines = await faceLines();
	return lines === null ? null : lines.join('\n');
}

/** Whether either face shows the unsaved badge. */
export async function faceDirty(): Promise<boolean> {
	return browser.execute((sel) => document.querySelector(sel) !== null, UNSAVED_BADGE);
}

/** Wait until the CodeMirror face is up and its text holds `marker`. */
export async function waitForFace(marker: string, timeout = 15_000): Promise<void> {
	await browser.waitUntil(async () => ((await faceText()) ?? '').includes(marker), {
		timeout,
		timeoutMsg: `the CodeMirror face never showed ${JSON.stringify(marker)} (now: ${JSON.stringify(((await faceText()) ?? '').slice(0, 80))})`,
	});
}

/**
 * Replace the whole text of the CodeMirror face with `text` (select all inside `.cm-content`,
 * then `insertText`). Returns false when there is no face.
 */
export async function replaceFaceText(text: string): Promise<boolean> {
	return browser.execute(
		(sel, t) => {
			const content = document.querySelector<HTMLElement>(sel);
			if (!content) return false;
			content.focus();
			const range = document.createRange();
			range.selectNodeContents(content);
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			return document.execCommand('insertText', false, t);
		},
		FACE_CONTENT,
		text,
	);
}

/** Append `extra` at the very end of the CodeMirror face (the caret goes to the end first). */
export async function appendToFace(extra: string): Promise<boolean> {
	return browser.execute(
		(sel, t) => {
			const content = document.querySelector<HTMLElement>(sel);
			if (!content) return false;
			content.focus();
			const lines = content.querySelectorAll('.cm-line');
			const last = lines[lines.length - 1];
			if (!last) return false;
			const range = document.createRange();
			range.selectNodeContents(last);
			range.collapse(false);
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			return document.execCommand('insertText', false, t);
		},
		FACE_CONTENT,
		extra,
	);
}

/** Put the face back to `onDisk` so nothing is dirty (the badge goes); no dialog is involved. */
export async function revertFace(onDisk: string): Promise<void> {
	if (!(await faceDirty())) return;
	await replaceFaceText(onDisk);
	await browser.waitUntil(async () => !(await faceDirty()), {
		timeout: 5_000,
		timeoutMsg: `the unsaved badge did not go after the text was put back (face: ${JSON.stringify(((await faceText()) ?? '').slice(0, 80))})`,
	});
}

// --- the ProseMirror face of a Markdown file (要件74 第2段) ---------------------------------

/**
 * The visible text of the ProseMirror face: the view's own document (`pmViewDesc.node` on the root,
 * set by prosemirror-view) with the top-level blocks joined by `\n` and atoms as a space; the DOM's
 * blocks when that internal is not there. Null = no Markdown face on screen (a text file, an image,
 * the empty state). Headings lose their `#`, so `# T\n\nbody\n` reads `T\nbody`.
 */
export async function mdFaceText(): Promise<string | null> {
	return browser.execute((sel) => {
		interface PMNodeLike {
			content: { size: number };
			textBetween(from: number, to: number, block?: string, leaf?: string): string;
		}
		const el = document.querySelector(sel) as (HTMLElement & { pmViewDesc?: { node?: PMNodeLike } }) | null;
		if (!el) return null;
		const node = el.pmViewDesc?.node;
		if (node && typeof node.textBetween === 'function') return node.textBetween(0, node.content.size, '\n', ' ');
		return Array.from(el.children).map((c) => c.textContent ?? '').join('\n');
	}, MD_FACE);
}

/** The text of whichever face is up: the CodeMirror lines, else the ProseMirror blocks; null when neither. */
export async function anyFaceText(): Promise<string | null> {
	const cm = await faceText();
	return cm !== null ? cm : await mdFaceText();
}

/**
 * Append `extra` at the very end of the ProseMirror face (the caret goes to the end of the last
 * top-level block first, then `insertText`). `extra` should hold no newline: a newline typed this way
 * splits the block or becomes a hard break, which is not what a "type something" gate needs.
 * Returns false when there is no face.
 */
export async function appendToMdFace(extra: string): Promise<boolean> {
	return browser.execute(
		(sel, t) => {
			const root = document.querySelector<HTMLElement>(sel);
			const last = root?.lastElementChild as HTMLElement | null;
			if (!root || !last) return false;
			root.focus();
			const range = document.createRange();
			range.selectNodeContents(last);
			range.collapse(false);
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			return document.execCommand('insertText', false, t);
		},
		MD_FACE,
		extra,
	);
}

/**
 * Delete the last `count` characters of the ProseMirror face's last top-level block (select them,
 * then `delete`) — the reverse of `appendToMdFace`, used to make a face clean again without a dialog.
 * Returns false when there is no face or the block holds fewer characters.
 */
export async function deleteMdFaceTail(count: number): Promise<boolean> {
	return browser.execute(
		(sel, n) => {
			const root = document.querySelector<HTMLElement>(sel);
			const last = root?.lastElementChild as HTMLElement | null;
			if (!root || !last || n <= 0) return false;
			const walker = document.createTreeWalker(last, NodeFilter.SHOW_TEXT);
			const texts: Text[] = [];
			for (let t = walker.nextNode(); t; t = walker.nextNode()) texts.push(t as Text);
			let remaining = n;
			let startNode: Text | null = null;
			let startOffset = 0;
			for (let i = texts.length - 1; i >= 0 && remaining > 0; i--) {
				const len = texts[i]!.length;
				if (len >= remaining) {
					startNode = texts[i]!;
					startOffset = len - remaining;
					remaining = 0;
				} else {
					remaining -= len;
				}
			}
			if (!startNode) return false;
			root.focus();
			const range = document.createRange();
			range.setStart(startNode, startOffset);
			range.setEnd(last, last.childNodes.length);
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			return document.execCommand('delete');
		},
		MD_FACE,
		count,
	);
}

/**
 * File ▸ New Session… ▸ Terminal (要件111 契約7・9: a terminal is a tmux session; the tmux-less terminal tab is gone).
 * Returns null once Terminal was chosen, else why not. Refused unless TMUX_TMPDIR is the throwaway folder under
 * VELLIS_GATE_TMUX_BASE (run-gate-spec.sh), so the app never makes a session on the user's tmux server. The Sessions
 * panel opens the menu only once tmux answered its first read, so the event is sent again until the menu is up.
 */
export async function chooseNewTerminalSession(): Promise<string | null> {
	const base = process.env.VELLIS_GATE_TMUX_BASE ?? '';
	const tmuxTmp = process.env.TMUX_TMPDIR ?? '';
	if (!base || !tmuxTmp.startsWith(`${base}/`)) return `TMUX_TMPDIR (${tmuxTmp}) is not the gate's throwaway folder; refusing to make a tmux session`;
	const menuShown = () => browser.execute(() => document.querySelector('.sessions-menu-launch[role="menu"]') !== null);
	const deadline = Date.now() + 20_000;
	while (!(await menuShown())) {
		if (Date.now() > deadline) return 'File ▸ New Session… did not open the Sessions panel’s kind menu (is tmux installed?)';
		await emitMenu('menu_new_session'); // src/lib/layout/tab-menu.ts MENU_NEW_SESSION_EVENT
		await browser.pause(700);
	}
	const chosen = await browser.execute(() => {
		const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.sessions-menu-launch[role="menu"] [role="menuitem"]'));
		const item = items.find((b) => b.textContent?.trim() === 'Terminal' && !b.disabled); // src/lib/tmux-panel.ts TMUX_LAUNCH_LABELS.shell
		item?.click();
		return !!item;
	});
	return chosen ? null : 'the kind menu has no Terminal item to choose';
}
