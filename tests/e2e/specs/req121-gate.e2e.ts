import { browser } from '@wdio/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	installGateRecorder,
	readCapturedIpc,
	readGateRecord,
	report,
	restoreGateRecorder,
	setIpcCapture,
	waitForAppMounted,
	waitForExplorerRow,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * Requirement #121 (files and folders dropped from the OS on the Explorer of an ssh root's window are written under that
 * root on the remote host) — AC-121-9, the device gate (docs/requirements/req-121.md 契約2〜6・9).
 *
 * `hook` (run-gate-spec.sh req121 hook; VELLIS_GATE_VARIANT=hook) — no real input, no Accessibility, so it runs from a
 * `claude --bg` session too. A webdriver build with the dev flag `devtools_menu` on (`-f webdriver,dev-features`, channel
 * dev), its first window on the disposable sshd's root (`ssh://vellis-e2e<dir>/root`; scripts/e2e-sshd.sh started with
 * VELLIS_E2E_SSHD_SFTP_HOME=1 by run-gate-spec.sh, so the sftp session starts in that sshd's fake home and every write
 * lands inside the run's temp dir). Nothing of the user's is reached: the sshd listens on 127.0.0.1 only, its ssh_config
 * and known_hosts are throwaway, the app's HOME is the sshd's fake home.
 *
 * Why the hook: a real OS drop is only taken when the browser made it (`Explorer.svelte` `handleDrop` returns on
 * `!event.isTrusted`), webdriver's events are synthetic, and a real drag needs Accessibility (req-120.md 判断の記録
 * 2026-12-20). The gate build puts `window.__vellisGateExplorerDrop(destRowUri | null, tree)` on the page
 * (src/lib/explorer-drop.ts GATE_EXPLORER_DROP_HOOK; Explorer.svelte, only while `devtools_menu` is on): the later half of
 * the drop — the destination decided from the row (resolveDropTarget), the limit, the same-names dialog, the send
 * (`explorer_upload_*`, the real Rust side and the real sshd), the progress line, the reload and the selection. What it
 * does NOT check: that a real OS drop reaches the page and passes the isTrusted / Files guard, and `readDroppedTree`
 * over real `webkitGetAsEntry` entries (the vitest wiring tests: Explorer.os-drop / Explorer.upload / explorer-drop).
 *
 * The tree handed to the hook (made as File objects in the page; the bytes are a pattern both sides compute):
 *   photo.png            3 MiB + 1234 bytes (several chunks: the progress line moves)
 *   日本語 メモ.txt        UTF-8 text (a space and Japanese in the name)
 *   album/               a folder
 *     inner.txt          UTF-8 text
 *     deep/              a nested folder
 *       deeper.bin       200 KiB + 7 bytes
 * = 6 items (pre-order: photo.png, 日本語 メモ.txt, album, album/inner.txt, album/deep, album/deep/deeper.bin).
 *
 * H1 (one `it`) — the first drop, on the `docs` folder row (契約2: a folder row = into that folder):
 *  - the build says `devtools_menu` (get_build_info), else `environment`; the hook is a function on window
 *  - the hook's promise settles (the queued send ran to its end) within 120 s
 *  - the progress (契約6; a MutationObserver installed before the hand-off keeps every text the Explorer's upload bar
 *    `[data-testid="explorer-upload-bar"]` showed, however briefly): the first progress text is
 *    `Uploading 1 of 6 · 0.0 MB of <total> MB`; every progress text has the form `Uploading <i> of 6 · <x> MB of <total> MB`
 *    with <i> and <x> never going back; the bytes moved (a text with <x> > 0.0); `Stop` is on the bar while it shows
 *    progress; then `Uploaded 6 items to docs`, gone within 10 s; no other text (no failure, no limit)
 *  - no same-names dialog (nothing was there yet)
 *  - the remote (契約3・5; the sshd's root read locally): docs/ gained exactly `photo.png`, `日本語 メモ.txt`, `album`;
 *    album/ holds exactly `inner.txt`, `deep`; album/deep/ exactly `deeper.bin`; each file byte for byte; no
 *    `.<name>.vellis-upload-xxxx` left anywhere under the root
 *  - the list (契約9): when `Uploaded 6 items to docs` first showed, the rows of the three were already in the Explorer and
 *    `docs/photo.png` (the first item sent) was the selected row (`.explorer-item.active`)
 *  - the commands: explorer_upload_conflicts once (destDir = <root>/docs), explorer_upload_begin once, make_dir for
 *    album and album/deep, file_start for the four files in order, finish once, abort never
 * H2 (one `it`) — the same tree dropped on the same row again (契約4):
 *  - one in-page dialog (role=dialog, a DOM element; no alert / confirm reached the stubbed OS dialogs) with exactly the
 *    buttons `Replace`, `Keep Both`, `Stop`, listing `photo.png`, `日本語 メモ.txt`, `album`; nothing begun and nothing
 *    written while it waits
 *  - `Keep Both` pressed (a click on the button in the page) → explorer_upload_begin with resolution `keepBoth`; the
 *    dialog shown once in all; `Uploaded 6 items to docs`
 *  - the remote: docs/ gained exactly `photo 2.png`, `日本語 メモ 2.txt`, `album 2` (album 2/inner.txt,
 *    album 2/deep/deeper.bin, byte for byte); the first drop's files unchanged byte for byte; no temporary name left
 *  - the list: `docs/photo 2.png` is the selected row when the notice showed
 * S: the real ~/.ssh/known_hosts and ~/.ssh/config were not written (size and mtime unchanged).
 *
 * One JSON line per judgement in `$VELLIS_GATE_SHOTS/req121-report.jsonl` (`pass`; a line without `pass` is a fact;
 * `gate: "environment"` = the environment stopped that gate, not the product). The last `it` fails when any judgement
 * failed, any gate was stopped by the environment or any gate was never judged, so the wdio exit status is the verdict.
 *
 * Build and run (from the repository root):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate121
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool        # lib.sh finds the app's pid by it
 *   export VELLIS_GATE_BIN=<out>/vellis-gate121 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req121 hook   # starts and stops its own disposable sshd (free port)
 *   rm -f ~/Library/Preferences/vellis-gate121.plist   # afterwards (lib.sh)
 * VELLIS_GATE_DRY=1 stops run-gate-spec.sh before the app (the sshd, the root and its sftp checked). Runs only under that
 * script (VELLIS_GATE_DEVICE=1). Not run on a device when written (2026-12-20): the red / green verdict belongs to the
 * test runner.
 *
 * `ipc` (run-gate-spec.sh req121 ipc; VELLIS_GATE_VARIANT=ipc; added 2026-12-21, reviewer R2) — the supplementary gate of
 * AC-121-9 that runs while the screen is locked: no AX, no real input, no window that must be visible (the page's
 * `document.visibilityState` may be `hidden`; it is only recorded). The same build and the same disposable sshd as `hook`
 * (a `devtools_menu` build is not needed: no hook is used). From the page of the ssh root's window (webdriver execute),
 * the page's real IPC (`window.__TAURI_INTERNALS__.invoke`, as @tauri-apps/api/core's `invoke`: the chunk is the raw body
 * with the `vellis-upload-id` header) calls the real commands — the real Rust side and the real sshd, as `hook` does, but
 * not the page's later half (the dialog, the progress line, the reload: `hook` and the vitest wiring tests). The tree:
 * `big photo.png` (3 MiB + 4321 bytes: 4 chunks of 1 MiB), `set/`, `set/日本語 メモ.txt`, `set/deep/`, `set/deep/deeper.bin`.
 *  - I1 (契約3・5) explorer_upload_conflicts → [] → explorer_upload_begin (replace, totalBytes = the sum) → make_dir /
 *       file_start → chunks → file_end for each, in pre-order → finish: every step ok; make_dir / file_end answer the rel
 *       paths as sent; the big file in 4 chunks; <root>/docs gained exactly `big photo.png` and `set`, the same shape, each
 *       file byte for byte; no `.vellis-upload-` / `.vellis-tmp-` / `.vellis-bak-` name left under the root
 *  - I2 (契約4) the same items again: explorer_upload_conflicts lists all five (nested too) with `file` / `dir` and writes
 *       nothing; begin with resolution keepBoth → make_dir answers `set 2`, `set 2/deep`; file_end answers
 *       `big photo 2.png`, `set 2/日本語 メモ.txt`, `set 2/deep/deeper.bin`; those written byte for byte beside the first
 *       ones (unchanged); no temporary name left
 *  - I3 (契約1・2・11) conflicts and begin are both refused for: destDir `<root>/..`, `<root>/docs/../..`, the root's sibling
 *       `<dir>/root-sibling`, the sshd home; a host the window does not show (`other.invalid`; the window's root with a
 *       destDir on another host; the same alias on port 2222); a local root (`file://…`, a plain path). Nothing written under
 *       the root or the sibling, no `escape.txt` in the home, beside the root or above it; no refusal text holds those paths
 *  - I4 (契約7) begin with totalBytes 1 GiB + 1 and 8 GiB → refused (`Items over 1 GB in total cannot be sent.` for the
 *       first), nothing written; exactly 1 GiB is taken (and finished with nothing sent, nothing written)
 *  - I5 a step of an upload that is not open (an id never begun; I1's finished one): make_dir / file_start / chunk /
 *       file_end / abort / finish refused as “no longer open”; a chunk without the header refused; nothing written
 *  - I6 a second window (new_window on the same root; its label is its webdriver handle): make_dir / file_start / chunk /
 *       finish with the first window's open upload id refused as “no longer open”; back in the first window that upload
 *       still finishes; nothing written. No second window → `environment`
 *  - S as above
 *   scripts/gate-device/run-gate-spec.sh req121 ipc   # VELLIS_GATE_DRY=1 stops before the app, as for hook
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
/** `hook` = H1・H2 (the gate build's drop hook over the real sshd; no real input); `ipc` = I1〜I6 (the page's real IPC over the real sshd; no real input, the window may be hidden). */
const VARIANT = process.env.VELLIS_GATE_VARIANT || 'hook';
const sshAlias = process.env.VELLIS_E2E_SSH_ALIAS ?? '';
const sshRootDir = process.env.VELLIS_E2E_SSH_ROOT ?? '';
const sshUri = process.env.VELLIS_E2E_SSH_URI ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const REPORT = 'req121-report.jsonl';
const COVER_WAIT_MS = Math.max(0, Number(process.env.VELLIS_GATE_COVER_WAIT ?? '60')) * 1000;

const pause = (ms: number) => browser.pause(ms);
const nfc = (s: string) => s.normalize('NFC');

/** src/lib/explorer-drop.ts GATE_EXPLORER_DROP_HOOK (written out: the gate does not import the product's code). */
const GATE_HOOK = '__vellisGateExplorerDrop';
const BAR_SELECTOR = 'aside.explorer [data-testid="explorer-upload-bar"]';
const UPLOAD_COMMANDS = [
	'explorer_upload_conflicts',
	'explorer_upload_begin',
	'explorer_upload_make_dir',
	'explorer_upload_file_start',
	'explorer_upload_chunk',
	'explorer_upload_file_end',
	'explorer_upload_abort',
	'explorer_upload_finish',
];
/** 契約5: the temporary name `.<name>.vellis-upload-<4 characters>`. */
const TEMP_NAME = /^\..*\.vellis-upload-.{4}$/;

// --- the tree ------------------------------------------------------------------------------------

type FileSpec = { kind: 'file'; name: string } & ({ seed: number; size: number } | { text: string });
type DirSpec = { kind: 'dir'; name: string; children: NodeSpec[] };
type NodeSpec = FileSpec | DirSpec;

const MiB = 1024 * 1024;
const TREE: NodeSpec[] = [
	{ kind: 'file', name: 'photo.png', seed: 121, size: 3 * MiB + 1234 },
	{ kind: 'file', name: '日本語 メモ.txt', text: '要件121 のゲート: リモートの Explorer へ送るメモ。\nline 2\n' },
	{
		kind: 'dir',
		name: 'album',
		children: [
			{ kind: 'file', name: 'inner.txt', text: 'inside the album\n' },
			{ kind: 'dir', name: 'deep', children: [{ kind: 'file', name: 'deeper.bin', seed: 9, size: 200 * 1024 + 7 }] },
		],
	},
];
const ITEM_COUNT = 6;
const FILE_PATHS = ['photo.png', '日本語 メモ.txt', 'album/inner.txt', 'album/deep/deeper.bin'];
const DIR_PATHS = ['album', 'album/deep'];

/**
 * The pattern bytes of a file (xorshift32 from the seed). The page builds the same bytes with its own copy of this
 * function (inside `handToHook`): a script cannot be passed to the page as code (the CSP has no 'unsafe-eval').
 */
function patternBytes(seed: number, size: number): Buffer {
	const out = Buffer.alloc(size);
	let x = seed >>> 0 || 1;
	for (let i = 0; i < size; i++) {
		x ^= x << 13;
		x >>>= 0;
		x ^= x >>> 17;
		x ^= x << 5;
		x >>>= 0;
		out[i] = x & 0xff;
	}
	return out;
}
const bytesOf = (f: FileSpec): Buffer => ('text' in f ? Buffer.from(f.text, 'utf8') : patternBytes(f.seed, f.size));
function fileAt(rel: string, nodes: NodeSpec[] = TREE): FileSpec {
	const [head, ...rest] = rel.split('/');
	const hit = nodes.find((n) => n.name === head);
	if (!hit) throw new Error(`no ${rel} in the tree`);
	if (rest.length === 0) {
		if (hit.kind !== 'file') throw new Error(`${rel} is a folder`);
		return hit;
	}
	if (hit.kind !== 'dir') throw new Error(`${head} is a file`);
	return fileAt(rest.join('/'), hit.children);
}
const TOTAL_BYTES = FILE_PATHS.reduce((n, p) => n + bytesOf(fileAt(p)).length, 0);
/** The product's MB (src/lib/explorer-drop.ts: bytes / 2^20, one decimal). */
const mb = (bytes: number) => `${(bytes / 2 ** 20).toFixed(1)} MB`;
const PROGRESS = new RegExp(`^Uploading (\\d+) of ${ITEM_COUNT} · (\\d+\\.\\d) MB of ${mb(TOTAL_BYTES).replace('.', '\\.')}$`);
const doneText = (folder: string) => `Uploaded ${ITEM_COUNT} items to ${folder}`;

// --- judgement -----------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
const judged = new Set<string>();

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	judged.add(gate);
	report(REPORT, { gate, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): never {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, reason, ...extra });
	throw new Error(`environment (${gate}): ${reason}`);
}
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}
function verdict(expected: string[]): void {
	const missing = expected.filter((g) => !judged.has(g));
	report(REPORT, { gate: 'verdict', pass: fails.length === 0 && environments.length === 0 && missing.length === 0, fails, environments, missing });
	if (fails.length || environments.length || missing.length) {
		throw new Error(`req121: ${fails.length} failed, ${environments.length} environment, ${missing.length} not judged — ${JSON.stringify({ fails, environments, missing })}`);
	}
}

// --- files (the sshd's root, read locally) ---------------------------------------------------------

const listDir = (dir: string): string[] | null => (fs.existsSync(dir) ? fs.readdirSync(dir).map(nfc).sort() : null);
const realSshFiles = () => ['known_hosts', 'config'].map((n) => path.join(os.userInfo().homedir, '.ssh', n));
const statOf = (f: string) => (fs.existsSync(f) ? { size: fs.statSync(f).size, mtimeMs: fs.statSync(f).mtimeMs } : null);
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].map(nfc).sort().join('\n') === [...b].map(nfc).sort().join('\n');
/** Every name under `dir` (relative, recursive), symbolic links not followed. */
function walk(dir: string, prefix = ''): string[] {
	const out: string[] = [];
	for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
		const rel = prefix ? `${prefix}/${name}` : name;
		out.push(rel);
		const full = path.join(dir, name);
		if (fs.lstatSync(full).isDirectory()) out.push(...walk(full, rel));
	}
	return out;
}
const tempNamesUnder = (dir: string) => walk(dir).filter((rel) => TEMP_NAME.test(path.basename(rel)));
const isDir = (p: string) => fs.existsSync(p) && fs.lstatSync(p).isDirectory();
const isFile = (p: string) => fs.existsSync(p) && fs.lstatSync(p).isFile();

/** Each file of the tree is under `top` (the remote folder of the top level; `rename` maps the top names) byte for byte. */
function judgeTreeWritten(G: string, docs: string, rename: (top: string) => string): void {
	const album = path.join(docs, rename('album'));
	judge(G, `“${rename('album')}/” holds exactly inner.txt and deep`, sameSet(listDir(album) ?? [], ['inner.txt', 'deep']), { album, inside: listDir(album) });
	judge(G, `“${rename('album')}/deep/” is a folder holding exactly deeper.bin`, isDir(path.join(album, 'deep')) && sameSet(listDir(path.join(album, 'deep')) ?? [], ['deeper.bin']), { inside: listDir(path.join(album, 'deep')) });
	for (const rel of FILE_PATHS) {
		const [top, ...rest] = rel.split('/');
		const there = path.join(docs, rename(top!), ...rest);
		const want = bytesOf(fileAt(rel));
		const got = isFile(there) ? fs.readFileSync(there) : null;
		judge(G, `“${path.relative(docs, there)}” is a plain file, byte for byte (${want.length} bytes)`, got !== null && got.equals(want), { there, size: got?.length ?? null });
	}
}

// --- the page --------------------------------------------------------------------------------------

interface PageAnswer {
	ok: boolean;
	value: unknown;
	/** Not `error`: webdriver reads a script result with an `error` field as a W3C error (req120-gate.e2e.ts). */
	reason: string | null;
}

async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, step = 250): Promise<{ value: T; ok: boolean }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!ok(value) && Date.now() < deadline) {
		await pause(step);
		value = await read();
	}
	return { value, ok: ok(value) };
}

/** Invoke `cmd` from the page and poll its answer (`window.__gate121ipc[key]`), so no async script waits on it. */
async function invokeAndWait(cmd: string, args: Record<string, unknown>): Promise<PageAnswer> {
	const key = `k${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
	await browser.execute(
		(c, k, a) => {
			const w = window as unknown as { __gate121ipc?: Record<string, PageAnswer | null>; __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown) => Promise<unknown> } };
			const store = (w.__gate121ipc ??= {});
			store[k] = null;
			w.__TAURI_INTERNALS__.invoke(c, a).then(
				(v) => {
					store[k] = { ok: true, value: v, reason: null };
				},
				(e) => {
					store[k] = { ok: false, value: null, reason: String(e) };
				},
			);
		},
		cmd,
		key,
		args,
	);
	const r = await waitFor(
		() => browser.execute((k) => (window as unknown as { __gate121ipc?: Record<string, PageAnswer | null> }).__gate121ipc?.[k] ?? null, key),
		(v) => v !== null,
		60_000,
	);
	if (!r.ok || !r.value) throw new Error(`${cmd}: no answer within 60 s`);
	return r.value;
}

interface BarSeen {
	t: number;
	text: string;
	stop: boolean;
	role: string | null;
	/** Of the watched row URIs, those in the Explorer at that moment. */
	rows: string[];
	/** The selected row's URI (`.explorer-item.active`) at that moment. */
	active: string | null;
}
interface DialogSeen {
	t: number;
	title: string;
	names: string[];
	buttons: string[];
	inPage: boolean;
}
interface Probe {
	bars: BarSeen[];
	dialogs: DialogSeen[];
}

/**
 * A MutationObserver on the page that keeps every text of the Explorer's upload bar (with Stop, the watched rows and the
 * selected row at that moment) and every same-names dialog that appeared, however briefly.
 */
async function installProbe(watch: string[]): Promise<void> {
	await browser.execute(
		(barSel, uris) => {
			const w = window as unknown as { __gate121probe?: Probe & { observer?: MutationObserver; seenDialogs?: WeakSet<Element> } };
			w.__gate121probe?.observer?.disconnect();
			const probe: Probe & { observer?: MutationObserver; seenDialogs: WeakSet<Element> } = { bars: [], dialogs: [], seenDialogs: new WeakSet() };
			let last = '\u0000';
			const take = () => {
				const bar = document.querySelector<HTMLElement>(barSel);
				let text = '';
				let stop = false;
				if (bar) {
					const copy = bar.cloneNode(true) as HTMLElement;
					stop = Array.from(bar.querySelectorAll('button')).some((b) => (b.textContent ?? '').trim() === 'Stop');
					copy.querySelectorAll('button').forEach((b) => b.remove());
					text = (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
				}
				const rows = Array.from(document.querySelectorAll<HTMLElement>('.explorer-item')).map((r) => r.title);
				const state = `${text}|${stop}`;
				if (state !== last) {
					last = state;
					probe.bars.push({
						t: Date.now(),
						text,
						stop,
						role: bar?.getAttribute('role') ?? null,
						rows: uris.filter((u) => rows.includes(u)),
						active: document.querySelector<HTMLElement>('.explorer-item.active')?.title ?? null,
					});
				}
				for (const d of Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'))) {
					if (probe.seenDialogs.has(d)) continue;
					probe.seenDialogs.add(d);
					probe.dialogs.push({
						t: Date.now(),
						title: (d.querySelector('h2')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
						names: Array.from(d.querySelectorAll('li')).map((li) => (li.textContent ?? '').trim()),
						buttons: Array.from(d.querySelectorAll('button')).map((b) => (b.textContent ?? '').trim()),
						inPage: document.body.contains(d),
					});
				}
			};
			probe.observer = new MutationObserver(take);
			probe.observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
			w.__gate121probe = probe;
			take();
		},
		BAR_SELECTOR,
		watch,
	);
}
async function readProbe(): Promise<Probe> {
	return browser.execute(() => {
		const p = (window as unknown as { __gate121probe?: Probe }).__gate121probe;
		return { bars: p ? [...p.bars] : [], dialogs: p ? [...p.dialogs] : [] };
	});
}
async function stopProbe(): Promise<void> {
	await browser.execute(() => {
		(window as unknown as { __gate121probe?: { observer?: MutationObserver } }).__gate121probe?.observer?.disconnect();
	});
}

/**
 * Build the tree in the page as File objects (the same pattern bytes) and hand it to the hook for `destRowUri`, without
 * waiting: the hook's promise is kept in `window.__gate121drop[key]` (`{ ok, reason }` when it settles). Answers the
 * hook's `typeof`.
 */
async function handToHook(destRowUri: string | null, key: string): Promise<string> {
	return browser.execute(
		(hookName, row, k, tree) => {
			const pattern = (seed: number, size: number): Uint8Array => {
				const out = new Uint8Array(size);
				let x = seed >>> 0 || 1;
				for (let i = 0; i < size; i++) {
					x ^= x << 13;
					x >>>= 0;
					x ^= x >>> 17;
					x ^= x << 5;
					x >>>= 0;
					out[i] = x & 0xff;
				}
				return out;
			};
			type Spec = { kind: 'file'; name: string; seed?: number; size?: number; text?: string } | { kind: 'dir'; name: string; children: Spec[] };
			type Built = { kind: 'file'; name: string; size: number; file: File } | { kind: 'dir'; name: string; children: Built[] };
			const build = (nodes: Spec[]): Built[] =>
				nodes.map((n) => {
					if (n.kind === 'dir') return { kind: 'dir', name: n.name, children: build(n.children) };
					const bytes = n.text !== undefined ? new TextEncoder().encode(n.text) : pattern(n.seed!, n.size!);
					const file = new File([bytes], n.name);
					return { kind: 'file', name: n.name, size: file.size, file };
				});
			const w = window as unknown as Record<string, unknown> & { __gate121drop?: Record<string, { ok: boolean; reason: string | null } | null> };
			const fn = w[hookName];
			if (typeof fn !== 'function') return typeof fn;
			const store = (w.__gate121drop ??= {});
			store[k] = null;
			Promise.resolve((fn as (r: string | null, t: unknown) => unknown)(row, { nodes: build(tree as unknown as Spec[]), skipped: 0 })).then(
				() => {
					store[k] = { ok: true, reason: null };
				},
				(e) => {
					store[k] = { ok: false, reason: String(e) };
				},
			);
			return 'function';
		},
		GATE_HOOK,
		destRowUri,
		key,
		TREE as unknown as Record<string, unknown>[],
	);
}
async function dropSettled(key: string, timeout: number): Promise<{ ok: boolean; value: { ok: boolean; reason: string | null } | null }> {
	return waitFor(
		() => browser.execute((k) => (window as unknown as { __gate121drop?: Record<string, { ok: boolean; reason: string | null } | null> }).__gate121drop?.[k] ?? null, key),
		(v) => v !== null,
		timeout,
	);
}

async function uploadCalls(mark: number): Promise<CapturedIpc[]> {
	return (await readCapturedIpc()).slice(mark).filter((c) => UPLOAD_COMMANDS.includes(c.cmd));
}
const argsOf = (c: CapturedIpc) => (c.args ?? {}) as Record<string, unknown>;

/** The progress judgements of one send (契約6). */
function judgeProgress(G: string, bars: BarSeen[], done: string): void {
	const shown = bars.filter((b) => b.text !== '');
	const progress = shown.filter((b) => b.text.startsWith('Uploading'));
	const parsed = progress.map((b) => PROGRESS.exec(b.text));
	const first = `Uploading 1 of ${ITEM_COUNT} · 0.0 MB of ${mb(TOTAL_BYTES)}`;
	judge(G, `while sending, the Explorer’s upload bar showed progress, the first “${first}”`, progress.length > 0 && progress[0]!.text === first, { texts: progress.map((b) => b.text) });
	judge(G, `every progress text reads “Uploading <i> of ${ITEM_COUNT} · <x> MB of ${mb(TOTAL_BYTES)}”`, progress.length > 0 && parsed.every((m) => m !== null), { texts: progress.map((b) => b.text) });
	const counts = parsed.map((m) => Number(m?.[1] ?? NaN));
	const sent = parsed.map((m) => Number(m?.[2] ?? NaN));
	judge(G, 'the item count and the bytes sent never go back; the bytes moved (a text over 0.0 MB)', counts.every((n, i) => i === 0 || n >= counts[i - 1]!) && sent.every((n, i) => i === 0 || n >= sent[i - 1]!) && sent.some((n) => n > 0) && counts.every((n) => n >= 1 && n <= ITEM_COUNT), { counts, sent });
	judge(G, 'the bar carried Stop while it showed progress, and is a status line (role=status)', progress.length > 0 && progress.every((b) => b.stop && b.role === 'status'), { bars: progress });
	judge(G, `then “${done}” (after the last progress text), and no other text (no failure, no limit)`, shown.length > 0 && shown[shown.length - 1]!.text === done && shown.every((b) => b.text === done || PROGRESS.test(b.text)), { texts: shown.map((b) => b.text) });
}

// =======================================================================================
describe('Requirement #121 AC-121-9 (hook) — a tree handed to the gate build’s Explorer drop hook on the ssh root’s window is written there over the real sshd (no real input)', function () {
	this.timeout(600_000);
	let sshStatBefore: Array<ReturnType<typeof statOf>> = [];
	const docsDir = () => path.join(sshRootDir, 'docs');
	const docsUri = () => `${sshUri}/docs`;
	let docsBefore: string[] = [];
	let firstDropOk = false;

	before(async function () {
		if (!DEVICE || VARIANT !== 'hook') this.skip();
		for (const [name, value] of Object.entries({
			VELLIS_E2E_SSH_ALIAS: sshAlias,
			VELLIS_E2E_SSH_ROOT: sshRootDir,
			VELLIS_E2E_SSH_URI: sshUri,
			VELLIS_E2E_SSH_HOME: sshHome,
		})) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req121 hook)`);
		}
		if (path.resolve(sshHome) === path.resolve(os.userInfo().homedir)) throw new Error('the sshd home is the real home; refusing');
		if (!isDir(docsDir())) throw new Error(`${docsDir()} is missing (scripts/e2e-sshd.sh makes it)`);
		sshStatBefore = realSshFiles().map(statOf);
		docsBefore = listDir(docsDir()) ?? [];
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcCapture(UPLOAD_COMMANDS);
		report(REPORT, { gate: 'setup', variant: VARIANT, sshUri, sshRootDir, sshHome, docsBefore, totalBytes: TOTAL_BYTES, sshStatBefore });
		await waitForExplorerRow(docsUri(), { timeout: 60_000 });
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'hook') return;
		await stopProbe().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
	});

	it('H1: two files and a nested folder handed to the hook on the `docs` row — the progress line, the same shape and bytes under <root>/docs on the host, the list read again with the first item selected', async () => {
		const G = 'H1';
		const v = await waitFor(() => browser.execute(() => document.visibilityState), (s) => s === 'visible', COVER_WAIT_MS, 500);
		if (!v.ok) environment(G, `the test window stayed hidden to its page for ${COVER_WAIT_MS / 1000} s (document.visibilityState=${v.value})`);

		const info = await invokeAndWait('get_build_info', {});
		const flags = ((info.value as { flags?: Record<string, boolean> } | null)?.flags ?? {}) as Record<string, boolean>;
		fact(G, 'get_build_info', { answer: info });
		if (!info.ok || flags.devtools_menu !== true) environment(G, 'this build does not have devtools_menu on (build it with -f webdriver,dev-features and no VELLIS_CHANNEL)', { answer: info });
		const hookType = await waitFor(() => browser.execute((name) => typeof (window as unknown as Record<string, unknown>)[name], GATE_HOOK), (t) => t === 'function', 30_000);
		must(G, `the Explorer’s hook window.${GATE_HOOK} is a function in the gate build`, hookType.ok, { hookType: hookType.value });
		must(G, 'none of the names is in <root>/docs yet (a fresh sshd)', !['photo.png', '日本語 メモ.txt', 'album'].some((n) => docsBefore.includes(nfc(n))), { docsBefore });

		const watch = ['photo.png', '日本語 メモ.txt', 'album'].map((n) => `${docsUri()}/${n}`);
		await installProbe(watch);
		const mark = (await readCapturedIpc()).length;
		const t0 = Date.now();
		const handed = await handToHook(docsUri(), 'h1');
		must(G, 'the hook took the tree', handed === 'function', { handed });
		const settled = await dropSettled('h1', 120_000);
		fact(G, 'the time from the hand-off to the end of the send', { ms: Date.now() - t0, settled: settled.value });
		must(G, 'the hook’s send ran to its end within 120 s (its promise resolved)', settled.ok && settled.value?.ok === true, { settled: settled.value });

		const done = doneText('docs');
		await waitFor(readProbe, (p) => p.bars.some((b) => b.text === done), 5_000);
		const gone = await waitFor(readProbe, (p) => p.bars.length > 0 && p.bars[p.bars.length - 1]!.text === '' && p.bars.some((b) => b.text === done), 10_000);
		const probe = gone.value;
		fact(G, 'what the bar showed', { bars: probe.bars });
		judgeProgress(G, probe.bars, done);
		judge(G, `“${done}” went away within 10 s`, gone.ok, { last: probe.bars[probe.bars.length - 1] ?? null });
		judge(G, 'no same-names dialog (nothing of the tree was there yet)', probe.dialogs.length === 0, { dialogs: probe.dialogs });

		// The remote (契約3・5).
		const docsNow = listDir(docsDir()) ?? [];
		const added = docsNow.filter((n) => !docsBefore.includes(n));
		judge(G, '<root>/docs gained exactly photo.png, 日本語 メモ.txt and album', sameSet(added, ['photo.png', '日本語 メモ.txt', 'album']), { docsBefore, docsNow });
		judge(G, 'album is a folder', isDir(path.join(docsDir(), 'album')), {});
		judgeTreeWritten(G, docsDir(), (top) => top);
		const temps = tempNamesUnder(sshRootDir);
		judge(G, 'no temporary name (.<name>.vellis-upload-xxxx) is left anywhere under the root', temps.length === 0, { temps });

		// The list (契約9).
		const atDone = probe.bars.find((b) => b.text === done) ?? null;
		judge(G, 'when the notice showed, the three new rows were already in the Explorer (read again right away)', atDone !== null && sameSet(atDone.rows, watch), { atDone, watch });
		judge(G, `when the notice showed, the first item sent (${watch[0]}) was the selected row`, atDone?.active === watch[0], { active: atDone?.active ?? null });

		// The commands (the design fixed for the send: one open send, folders then files in pre-order).
		const calls = await uploadCalls(mark);
		const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
		fact(G, 'the explorer_upload_* commands', { calls: calls.map((c) => ({ cmd: c.cmd, args: c.cmd === 'explorer_upload_chunk' ? null : c.args, ok: c.ok, body: c.body })) });
		judge(G, 'explorer_upload_conflicts once, for destDir <root>/docs, answered no conflict', of('explorer_upload_conflicts').length === 1 && argsOf(of('explorer_upload_conflicts')[0]!).destDir === docsUri() && Array.isArray(of('explorer_upload_conflicts')[0]!.body) && (of('explorer_upload_conflicts')[0]!.body as unknown[]).length === 0, { conflicts: of('explorer_upload_conflicts') });
		judge(G, `explorer_upload_begin once, for destDir <root>/docs and totalBytes ${TOTAL_BYTES}`, of('explorer_upload_begin').length === 1 && argsOf(of('explorer_upload_begin')[0]!).destDir === docsUri() && argsOf(of('explorer_upload_begin')[0]!).totalBytes === TOTAL_BYTES, { begin: of('explorer_upload_begin') });
		judge(G, 'explorer_upload_make_dir for album and album/deep, in that order', JSON.stringify(of('explorer_upload_make_dir').map((c) => nfc(String(argsOf(c).relPath)))) === JSON.stringify(DIR_PATHS), { makeDir: of('explorer_upload_make_dir').map((c) => argsOf(c).relPath) });
		judge(G, 'explorer_upload_file_start for the four files, in pre-order', JSON.stringify(of('explorer_upload_file_start').map((c) => nfc(String(argsOf(c).relPath)))) === JSON.stringify(FILE_PATHS.map(nfc)), { fileStart: of('explorer_upload_file_start').map((c) => argsOf(c).relPath) });
		judge(G, 'every command answered without an error; explorer_upload_finish once; explorer_upload_abort never', calls.every((c) => c.ok) && of('explorer_upload_finish').length === 1 && of('explorer_upload_abort').length === 0, { failed: calls.filter((c) => !c.ok).map((c) => ({ cmd: c.cmd, body: c.body })) });
		firstDropOk = true;
	});

	it('H2: the same tree on the same row again — one in-page dialog Replace / Keep Both / Stop; Keep Both writes “photo 2.png”, “日本語 メモ 2.txt”, “album 2” beside the first ones', async () => {
		const G = 'H2';
		if (!firstDropOk) environment(G, 'H1 did not get through, so the names are not there to clash with');
		const docsMid = listDir(docsDir()) ?? [];
		const watch = ['photo 2.png', '日本語 メモ 2.txt', 'album 2'].map((n) => `${docsUri()}/${n}`);
		await installProbe(watch);
		const mark = (await readCapturedIpc()).length;
		const osDialogsBefore = (await readGateRecord()).dialogs.length;

		const handed = await handToHook(docsUri(), 'h2');
		must(G, 'the hook took the tree', handed === 'function', { handed });
		const asked = await waitFor(readProbe, (p) => p.dialogs.length > 0, 30_000);
		must(G, 'a same-names dialog appeared in the page within 30 s', asked.ok, { probe: asked.value });
		const dialog = asked.value.dialogs[0]!;
		fact(G, 'the dialog', { dialog });
		judge(G, 'the dialog is an element of the page (role=dialog) with exactly the buttons Replace, Keep Both and Stop', dialog.inPage && sameSet(dialog.buttons, ['Replace', 'Keep Both', 'Stop']), { buttons: dialog.buttons });
		judge(G, 'it names photo.png, 日本語 メモ.txt and album', ['photo.png', '日本語 メモ.txt', 'album'].every((n) => dialog.names.map(nfc).includes(nfc(n))), { names: dialog.names });
		await pause(500);
		judge(G, 'while it waits, nothing was begun and nothing was written (<root>/docs as it was)', (await uploadCalls(mark)).filter((c) => c.cmd !== 'explorer_upload_conflicts').length === 0 && sameSet(listDir(docsDir()) ?? [], docsMid), { calls: (await uploadCalls(mark)).map((c) => c.cmd), docs: listDir(docsDir()) });

		const pressed = await browser.execute(() => {
			const d = document.querySelector<HTMLElement>('[role="dialog"]');
			const b = d ? Array.from(d.querySelectorAll<HTMLButtonElement>('button')).find((x) => (x.textContent ?? '').trim() === 'Keep Both') : undefined;
			if (!b) return false;
			b.click();
			return true;
		});
		must(G, 'Keep Both was pressed (a click on the dialog’s button in the page)', pressed, {});
		const settled = await dropSettled('h2', 120_000);
		must(G, 'the send ran to its end within 120 s (the hook’s promise resolved)', settled.ok && settled.value?.ok === true, { settled: settled.value });

		const done = doneText('docs');
		const seen = await waitFor(readProbe, (p) => p.bars.some((b) => b.text === done), 5_000);
		const probe = seen.value;
		fact(G, 'what the bar showed', { bars: probe.bars });
		judgeProgress(G, probe.bars, done);
		judge(G, 'the dialog was shown once in all (one question per drop); no alert / confirm reached the OS dialogs', probe.dialogs.length === 1 && (await readGateRecord()).dialogs.length === osDialogsBefore, { dialogs: probe.dialogs, osDialogs: (await readGateRecord()).dialogs });

		const calls = await uploadCalls(mark);
		const begin = calls.filter((c) => c.cmd === 'explorer_upload_begin');
		fact(G, 'the explorer_upload_* commands', { calls: calls.map((c) => ({ cmd: c.cmd, args: c.cmd === 'explorer_upload_chunk' ? null : c.args, ok: c.ok, body: c.body })) });
		judge(G, 'explorer_upload_begin once, with resolution keepBoth', begin.length === 1 && argsOf(begin[0]!).resolution === 'keepBoth', { begin });
		judge(G, 'every command answered without an error; explorer_upload_abort never', calls.every((c) => c.ok) && calls.every((c) => c.cmd !== 'explorer_upload_abort'), { failed: calls.filter((c) => !c.ok).map((c) => ({ cmd: c.cmd, body: c.body })) });

		// The remote (契約4: Keep Both = `name 2.ext`; the top folder renamed, its insides written fresh beneath).
		const docsNow = listDir(docsDir()) ?? [];
		const added = docsNow.filter((n) => !docsMid.includes(n));
		judge(G, '<root>/docs gained exactly “photo 2.png”, “日本語 メモ 2.txt” and “album 2”', sameSet(added, ['photo 2.png', '日本語 メモ 2.txt', 'album 2']), { docsMid, docsNow });
		const renamed = (top: string) => ({ 'photo.png': 'photo 2.png', '日本語 メモ.txt': '日本語 メモ 2.txt', album: 'album 2' })[top] ?? top;
		judgeTreeWritten(G, docsDir(), renamed);
		judgeTreeWritten(G, docsDir(), (top) => top);
		const temps = tempNamesUnder(sshRootDir);
		judge(G, 'no temporary name (.<name>.vellis-upload-xxxx) is left anywhere under the root', temps.length === 0, { temps });

		// The list (契約9).
		const atDone = probe.bars.find((b) => b.text === done) ?? null;
		judge(G, 'when the notice showed, the three new rows were in the Explorer', atDone !== null && sameSet(atDone.rows, watch), { atDone, watch });
		judge(G, `when the notice showed, the first item sent under its final name (${watch[0]}) was the selected row`, atDone?.active === watch[0], { active: atDone?.active ?? null });
	});

	it('S: the real ~/.ssh/known_hosts and ~/.ssh/config were not written', () => {
		const now = realSshFiles().map(statOf);
		judge('S', 'their size and mtime are unchanged (or they still do not exist)', JSON.stringify(now) === JSON.stringify(sshStatBefore), { before: sshStatBefore, after: now });
	});

	it('hook verdict: every gate judged, none failed, none stopped by the environment', () => {
		verdict(['H1', 'H2', 'S']);
	});
});

// =======================================================================================
// `ipc`: the explorer_upload_* commands over the real sshd, from the page (no real input; the page may be hidden).

/** src/lib/explorer-drop.ts UPLOAD_ID_HEADER / CHUNK_BYTES (written out: the gate does not import the product's code). */
const UPLOAD_ID_HEADER = 'vellis-upload-id';
const CHUNK_BYTES = 1 * MiB;
/** src-tauri/src/fs/ssh_upload.rs UPLOAD_MAX_TOTAL_BYTES (1024^3) and OVER_LIMIT_MESSAGE. */
const LIMIT_BYTES = 1024 ** 3;
const OVER_LIMIT_MESSAGE = 'Items over 1 GB in total cannot be sent.';
/** What a step of an upload that is not open (another window's, a finished one, one never begun) answers (NO_UPLOAD). */
const NOT_OPEN = /no longer open/i;
/** Every scratch name Vellis writes on the host: the upload's temp, ssh_write's temp and backup. */
const SCRATCH = /\.vellis-(upload|tmp|bak)-/;

type Content = { seed: number; size: number } | { text: string };
type IpcItem = { kind: 'dir'; rel: string } | { kind: 'file'; rel: string; content: Content };

/** The tree the ipc gates send (pre-order; a 3 MiB+ file, so it goes in several 1 MiB chunks; a space and Japanese in names). */
const IPC_TREE: IpcItem[] = [
	{ kind: 'file', rel: 'big photo.png', content: { seed: 1211, size: 3 * MiB + 4321 } },
	{ kind: 'dir', rel: 'set' },
	{ kind: 'file', rel: 'set/日本語 メモ.txt', content: { text: '要件121 ipc のメモ\n2 行目\n' } },
	{ kind: 'dir', rel: 'set/deep' },
	{ kind: 'file', rel: 'set/deep/deeper.bin', content: { seed: 77, size: 300 * 1024 + 3 } },
];
/** The 3 MiB+ file (the one that must go in several chunks). */
const BIG_FILE = IPC_TREE[0] as Extract<IpcItem, { kind: 'file' }>;
const contentBytes = (c: Content): Buffer => ('text' in c ? Buffer.from(c.text, 'utf8') : patternBytes(c.seed, c.size));
/** The `items` the page hands Rust (src/lib/explorer-drop.ts flattenTree: `{ relPath, kind: 'dir' }` / `{ relPath, kind: 'file', size }`). */
const uploadItemsOf = (tree: IpcItem[]) =>
	tree.map((i) => (i.kind === 'dir' ? { relPath: i.rel, kind: 'dir' } : { relPath: i.rel, kind: 'file', size: contentBytes(i.content).length }));
const totalOf = (tree: IpcItem[]) => tree.reduce((n, i) => n + (i.kind === 'file' ? contentBytes(i.content).length : 0), 0);

interface InvokeSpec {
	/** The JSON args. */
	json?: Record<string, unknown>;
	/** The raw body instead: bytes [at, end) of `content`, built in the page (the same pattern). */
	chunk?: { content: Content; at: number; end: number };
	/** The invoke's headers (the chunk's `vellis-upload-id`). */
	headers?: Record<string, string>;
}

/**
 * Invoke `cmd` through the page's real IPC (`window.__TAURI_INTERNALS__.invoke`, as @tauri-apps/api/core's `invoke` does:
 * args, then `{ headers }`) and poll its answer (`window.__gate121raw[key]`), so no async script waits on it. Nothing here
 * needs the page to be visible.
 */
async function invokeIpc(cmd: string, spec: InvokeSpec = {}): Promise<PageAnswer> {
	const key = `r${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
	await browser.execute(
		(c: string, k: string, s: InvokeSpec) => {
			const w = window as unknown as {
				__gate121raw?: Record<string, PageAnswer | null>;
				__TAURI_INTERNALS__: { invoke: (c: string, a?: unknown, o?: unknown) => Promise<unknown> };
			};
			const store = (w.__gate121raw ??= {});
			store[k] = null;
			let payload: unknown = s.json ?? {};
			if (s.chunk) {
				const content = s.chunk.content as { seed?: number; size?: number; text?: string };
				let bytes: Uint8Array;
				if (content.text !== undefined) {
					bytes = new TextEncoder().encode(content.text);
				} else {
					bytes = new Uint8Array(content.size!);
					let x = content.seed! >>> 0 || 1;
					for (let i = 0; i < bytes.length; i++) {
						x ^= x << 13;
						x >>>= 0;
						x ^= x >>> 17;
						x ^= x << 5;
						x >>>= 0;
						bytes[i] = x & 0xff;
					}
				}
				payload = bytes.slice(s.chunk.at, s.chunk.end);
			}
			w.__TAURI_INTERNALS__.invoke(c, payload, s.headers ? { headers: s.headers } : undefined).then(
				(v) => {
					store[k] = { ok: true, value: v ?? null, reason: null };
				},
				(e) => {
					store[k] = { ok: false, value: null, reason: String(e) };
				},
			);
		},
		cmd,
		key,
		spec,
	);
	const r = await waitFor(
		() => browser.execute((k) => (window as unknown as { __gate121raw?: Record<string, PageAnswer | null> }).__gate121raw?.[k] ?? null, key),
		(v) => v !== null,
		60_000,
	);
	if (!r.ok || !r.value) throw new Error(`${cmd}: no answer within 60 s`);
	return r.value;
}

interface SendResult {
	/** What explorer_upload_make_dir answered, in order. */
	made: string[];
	/** What explorer_upload_file_end answered, in order. */
	ended: string[];
	/** The chunks sent for each file (by its rel). */
	chunks: Record<string, number>;
	/** The first step that failed (the send stops there). */
	failed: { cmd: string; rel: string; reason: string | null } | null;
}

/** Send `tree` through the open upload `uploadId` as the page does: make_dir, or file_start → chunks of 1 MiB → file_end. */
async function sendTree(uploadId: unknown, tree: IpcItem[]): Promise<SendResult> {
	const out: SendResult = { made: [], ended: [], chunks: {}, failed: null };
	const headers = { [UPLOAD_ID_HEADER]: String(uploadId) };
	for (const item of tree) {
		if (item.kind === 'dir') {
			const a = await invokeIpc('explorer_upload_make_dir', { json: { uploadId, relPath: item.rel } });
			if (!a.ok) return { ...out, failed: { cmd: 'explorer_upload_make_dir', rel: item.rel, reason: a.reason } };
			out.made.push(nfc(String(a.value)));
			continue;
		}
		const s = await invokeIpc('explorer_upload_file_start', { json: { uploadId, relPath: item.rel } });
		if (!s.ok) return { ...out, failed: { cmd: 'explorer_upload_file_start', rel: item.rel, reason: s.reason } };
		const size = contentBytes(item.content).length;
		out.chunks[item.rel] = 0;
		for (let at = 0; at < size; at += CHUNK_BYTES) {
			const c = await invokeIpc('explorer_upload_chunk', { chunk: { content: item.content, at, end: Math.min(at + CHUNK_BYTES, size) }, headers });
			if (!c.ok) return { ...out, failed: { cmd: 'explorer_upload_chunk', rel: item.rel, reason: c.reason } };
			out.chunks[item.rel] = (out.chunks[item.rel] ?? 0) + 1;
		}
		const e = await invokeIpc('explorer_upload_file_end', { json: { uploadId } });
		if (!e.ok) return { ...out, failed: { cmd: 'explorer_upload_file_end', rel: item.rel, reason: e.reason } };
		out.ended.push(nfc(String(e.value)));
	}
	return out;
}

/** Each file of `tree` is under `docs` at `place(rel)`, byte for byte; each folder is a plain folder. */
function judgeIpcTreeWritten(G: string, docs: string, tree: IpcItem[], place: (rel: string) => string): void {
	for (const item of tree) {
		const there = path.join(docs, ...place(item.rel).split('/'));
		if (item.kind === 'dir') {
			judge(G, `“${place(item.rel)}” is a plain folder`, isDir(there), { there });
			continue;
		}
		const want = contentBytes(item.content);
		const got = isFile(there) ? fs.readFileSync(there) : null;
		judge(G, `“${place(item.rel)}” is a plain file, byte for byte (${want.length} bytes)`, got !== null && got.equals(want), { there, size: got?.length ?? null });
	}
}
/** The folder `dir` holds exactly the names of `tree` directly in `parentRel` (renamed by `place`). */
function judgeIpcShape(G: string, docs: string, tree: IpcItem[], place: (rel: string) => string): void {
	for (const parentRel of ['set', 'set/deep']) {
		const want = tree.filter((i) => path.posix.dirname(i.rel) === parentRel).map((i) => path.posix.basename(place(i.rel)));
		const dir = path.join(docs, ...place(parentRel).split('/'));
		judge(G, `“${place(parentRel)}/” holds exactly ${want.join(', ')}`, sameSet(listDir(dir) ?? [], want), { dir, inside: listDir(dir) });
	}
}
const scratchUnder = (dir: string) => walk(dir).filter((rel) => SCRATCH.test(path.basename(rel)));
/** Everything under `dir` (names, kinds, sizes), to see that nothing was written. */
const snapshotOf = (dir: string) =>
	walk(dir)
		.map(nfc)
		.sort()
		.map((rel) => {
			const st = fs.lstatSync(path.join(dir, rel));
			return `${rel}:${st.isDirectory() ? 'd' : st.isFile() ? `f${st.size}` : 'o'}`;
		})
		.join('\n');

describe('Requirement #121 AC-121-9 (ipc) — explorer_upload_* over the real sshd from the ssh root’s window, through the page’s real IPC (no real input, no Accessibility; the window may be hidden)', function () {
	this.timeout(600_000);
	let sshStatBefore: Array<ReturnType<typeof statOf>> = [];
	const docsDir = () => path.join(sshRootDir, 'docs');
	const docsUri = () => `${sshUri}/docs`;
	const sshDir = () => path.dirname(sshRootDir);
	const siblingDir = () => path.join(sshDir(), 'root-sibling');
	const uriOn = (host: string, p: string) => `ssh://${host}${p}`;
	let firstOk = false;
	let firstUploadId: unknown = null;

	before(async function () {
		if (!DEVICE || VARIANT !== 'ipc') this.skip();
		for (const [name, value] of Object.entries({
			VELLIS_E2E_SSH_ALIAS: sshAlias,
			VELLIS_E2E_SSH_ROOT: sshRootDir,
			VELLIS_E2E_SSH_URI: sshUri,
			VELLIS_E2E_SSH_HOME: sshHome,
		})) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req121 ipc)`);
		}
		if (path.resolve(sshHome) === path.resolve(os.userInfo().homedir)) throw new Error('the sshd home is the real home; refusing');
		if (!isDir(docsDir())) throw new Error(`${docsDir()} is missing (scripts/e2e-sshd.sh makes it)`);
		if (sshUri !== uriOn(sshAlias, sshRootDir)) throw new Error(`VELLIS_E2E_SSH_URI (${sshUri}) is not ssh://<alias><root> (scripts/e2e-sshd.sh)`);
		// A sibling of the root (inside the run's temp dir), so that a write outside the root would be seen.
		fs.mkdirSync(siblingDir(), { recursive: true });
		fs.writeFileSync(path.join(siblingDir(), 'keep.txt'), 'req121 ipc: a sibling of the root\n');
		sshStatBefore = realSshFiles().map(statOf);
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		report(REPORT, { gate: 'setup', variant: VARIANT, sshUri, sshRootDir, sshHome, siblingDir: siblingDir(), totalBytes: totalOf(IPC_TREE), sshStatBefore, visibility: await browser.execute(() => document.visibilityState) });
		// The window shows the root (its rows are read from the host), so the window's root is the ssh one.
		await waitForExplorerRow(docsUri(), { timeout: 60_000 });
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'ipc') return;
		await restoreGateRecorder().catch(() => undefined);
	});

	it('I1: conflicts (none) → begin → make_dir / file_start / chunks (raw body + vellis-upload-id; a 3 MiB+ file in several) / file_end → finish write the tree under <root>/docs, the same shape and bytes, no temporary name left', async () => {
		const G = 'I1';
		const docsBefore = listDir(docsDir()) ?? [];
		must(G, 'none of the names is in <root>/docs yet (a fresh sshd)', !['big photo.png', 'set'].some((n) => docsBefore.includes(n)), { docsBefore });
		const items = uploadItemsOf(IPC_TREE);
		const total = totalOf(IPC_TREE);

		const conflicts = await invokeIpc('explorer_upload_conflicts', { json: { root: sshUri, destDir: docsUri(), items } });
		fact(G, 'explorer_upload_conflicts', { answer: conflicts });
		judge(G, 'explorer_upload_conflicts answers [] (nothing of the tree is there)', conflicts.ok && Array.isArray(conflicts.value) && (conflicts.value as unknown[]).length === 0, { answer: conflicts });

		const begin = await invokeIpc('explorer_upload_begin', { json: { root: sshUri, destDir: docsUri(), resolution: 'replace', totalBytes: total } });
		fact(G, 'explorer_upload_begin', { answer: begin, totalBytes: total });
		must(G, 'explorer_upload_begin answers an upload id', begin.ok && (typeof begin.value === 'number' || typeof begin.value === 'string'), { answer: begin });
		firstUploadId = begin.value;

		const t0 = Date.now();
		const sent = await sendTree(begin.value, IPC_TREE);
		fact(G, 'the steps', { sent, ms: Date.now() - t0 });
		must(G, 'every make_dir / file_start / chunk / file_end answered without an error', sent.failed === null, { failed: sent.failed });
		const finish = await invokeIpc('explorer_upload_finish', { json: { uploadId: begin.value } });
		must(G, 'explorer_upload_finish answered without an error', finish.ok, { answer: finish });

		judge(G, 'make_dir answered “set” and “set/deep” (made where asked)', JSON.stringify(sent.made) === JSON.stringify(['set', 'set/deep'].map(nfc)), { made: sent.made });
		judge(G, 'file_end answered each file’s own rel path', JSON.stringify(sent.ended) === JSON.stringify(IPC_TREE.filter((i) => i.kind === 'file').map((i) => nfc(i.rel))), { ended: sent.ended });
		const bigChunks = Math.ceil(contentBytes(BIG_FILE.content).length / CHUNK_BYTES);
		judge(G, `“${BIG_FILE.rel}” went in several chunks of ${CHUNK_BYTES} bytes (${bigChunks})`, bigChunks > 1 && sent.chunks[BIG_FILE.rel] === bigChunks, { chunks: sent.chunks });

		const docsNow = listDir(docsDir()) ?? [];
		judge(G, '<root>/docs gained exactly “big photo.png” and “set”', sameSet(docsNow.filter((n) => !docsBefore.includes(n)), ['big photo.png', 'set']), { docsBefore, docsNow });
		judgeIpcShape(G, docsDir(), IPC_TREE, (rel) => rel);
		judgeIpcTreeWritten(G, docsDir(), IPC_TREE, (rel) => rel);
		const scratch = scratchUnder(sshRootDir);
		judge(G, 'no temporary name (.<name>.vellis-upload-xxxx, .vellis-tmp-, .vellis-bak-) is left anywhere under the root', scratch.length === 0, { scratch });
		firstOk = true;
	});

	it('I2: the same names again — explorer_upload_conflicts lists them (nested too) and writes nothing; begin with resolution keepBoth writes “big photo 2.png” and “set 2/…” beside the first ones', async () => {
		const G = 'I2';
		if (!firstOk) environment(G, 'I1 did not get through, so the names are not there to clash with');
		const items = uploadItemsOf(IPC_TREE);
		const before = snapshotOf(sshRootDir);
		const docsMid = listDir(docsDir()) ?? [];

		const conflicts = await invokeIpc('explorer_upload_conflicts', { json: { root: sshUri, destDir: docsUri(), items } });
		fact(G, 'explorer_upload_conflicts', { answer: conflicts });
		const got = conflicts.ok && Array.isArray(conflicts.value) ? (conflicts.value as Array<{ relPath?: unknown; existing?: unknown }>).map((c) => `${nfc(String(c.relPath))}:${String(c.existing)}`) : null;
		const want = IPC_TREE.map((i) => `${nfc(i.rel)}:${i.kind}`);
		judge(G, 'explorer_upload_conflicts lists every name of the tree with what is there (file / dir), nested ones too', got !== null && sameSet(got, want), { got, want });
		judge(G, 'explorer_upload_conflicts wrote nothing (the root as it was)', snapshotOf(sshRootDir) === before, {});

		const begin = await invokeIpc('explorer_upload_begin', { json: { root: sshUri, destDir: docsUri(), resolution: 'keepBoth', totalBytes: totalOf(IPC_TREE) } });
		must(G, 'explorer_upload_begin with resolution keepBoth answers an upload id', begin.ok && begin.value !== null, { answer: begin });
		const sent = await sendTree(begin.value, IPC_TREE);
		fact(G, 'the steps', { sent });
		must(G, 'every step answered without an error', sent.failed === null, { failed: sent.failed });
		const finish = await invokeIpc('explorer_upload_finish', { json: { uploadId: begin.value } });
		must(G, 'explorer_upload_finish answered without an error', finish.ok, { answer: finish });

		const kept = (rel: string) => (rel === 'big photo.png' ? 'big photo 2.png' : rel === 'set' || rel.startsWith('set/') ? `set 2${rel.slice(3)}` : rel);
		judge(G, 'make_dir answered “set 2” and “set 2/deep” (the top folder kept apart, its insides beneath it)', JSON.stringify(sent.made) === JSON.stringify(['set 2', 'set 2/deep'].map(nfc)), { made: sent.made });
		judge(G, 'file_end answered “big photo 2.png”, “set 2/日本語 メモ.txt”, “set 2/deep/deeper.bin”', JSON.stringify(sent.ended) === JSON.stringify(IPC_TREE.filter((i) => i.kind === 'file').map((i) => nfc(kept(i.rel)))), { ended: sent.ended });
		const docsNow = listDir(docsDir()) ?? [];
		judge(G, '<root>/docs gained exactly “big photo 2.png” and “set 2”', sameSet(docsNow.filter((n) => !docsMid.includes(n)), ['big photo 2.png', 'set 2']), { docsMid, docsNow });
		judgeIpcShape(G, docsDir(), IPC_TREE, kept);
		judgeIpcTreeWritten(G, docsDir(), IPC_TREE, kept);
		judgeIpcTreeWritten(G, docsDir(), IPC_TREE, (rel) => rel);
		const scratch = scratchUnder(sshRootDir);
		judge(G, 'no temporary name is left anywhere under the root', scratch.length === 0, { scratch });
	});

	it('I3: a destDir outside the root (`..`, the root’s sibling, the sshd home), a host the window does not show, and a local root — conflicts and begin are refused, nothing is written, the refusals carry no path', async () => {
		const G = 'I3';
		const items = [{ relPath: 'escape.txt', kind: 'file', size: 5 }];
		const rootBefore = snapshotOf(sshRootDir);
		const siblingBefore = snapshotOf(siblingDir());
		// The app runs in the sshd home (its settings may change there meanwhile): only the name sent is looked for there.
		const escapes = () => [sshHome, sshDir(), path.dirname(sshDir())].filter((d) => fs.existsSync(path.join(d, 'escape.txt')));
		const escapesBefore = escapes();
		const cases: Array<{ what: string; root: string; destDir: string }> = [
			{ what: 'destDir <root>/.. (`..`)', root: sshUri, destDir: `${sshUri}/..` },
			{ what: 'destDir <root>/docs/../.. (`..` inside)', root: sshUri, destDir: `${docsUri()}/../..` },
			{ what: 'destDir the root’s sibling <dir>/root-sibling', root: sshUri, destDir: uriOn(sshAlias, siblingDir()) },
			{ what: 'destDir the sshd home', root: sshUri, destDir: uriOn(sshAlias, sshHome) },
			{ what: 'a host the window does not show (root and destDir on other.invalid)', root: uriOn('other.invalid', sshRootDir), destDir: uriOn('other.invalid', `${sshRootDir}/docs`) },
			{ what: 'the window’s root, destDir on another host', root: sshUri, destDir: uriOn('other.invalid', `${sshRootDir}/docs`) },
			{ what: 'the same host on another port (vellis-e2e:2222)', root: uriOn(`${sshAlias}:2222`, sshRootDir), destDir: uriOn(`${sshAlias}:2222`, `${sshRootDir}/docs`) },
			{ what: 'a local root (file://)', root: `file://${sshRootDir}`, destDir: `file://${sshRootDir}/docs` },
			{ what: 'a local root (a plain path)', root: sshRootDir, destDir: `${sshRootDir}/docs` },
		];
		const reasons: string[] = [];
		for (const c of cases) {
			const conflicts = await invokeIpc('explorer_upload_conflicts', { json: { root: c.root, destDir: c.destDir, items } });
			judge(G, `${c.what}: explorer_upload_conflicts is refused`, !conflicts.ok, { case: c, answer: conflicts });
			const begin = await invokeIpc('explorer_upload_begin', { json: { root: c.root, destDir: c.destDir, resolution: 'replace', totalBytes: 5 } });
			judge(G, `${c.what}: explorer_upload_begin is refused`, !begin.ok, { case: c, answer: begin });
			// Opened all the same: close it so that the window's one upload is free for the next gates.
			if (begin.ok) await invokeIpc('explorer_upload_finish', { json: { uploadId: begin.value } });
			for (const a of [conflicts, begin]) if (!a.ok && a.reason) reasons.push(a.reason);
		}
		judge(G, 'nothing was written under the root', snapshotOf(sshRootDir) === rootBefore, {});
		judge(G, 'nothing was written in the root’s sibling', snapshotOf(siblingDir()) === siblingBefore, {});
		judge(G, 'no escape.txt appeared in the sshd home, beside the root or above it', escapes().length === escapesBefore.length, { before: escapesBefore, after: escapes() });
		judge(G, 'no refusal names a path (the root’s folder, the sibling, the home; 契約11)', reasons.every((r) => ![sshRootDir, siblingDir(), sshHome, sshDir()].some((p) => r.includes(p))), { reasons });
	});

	it('I4: a totalBytes over 1 GiB is refused by explorer_upload_begin before anything is written; exactly 1 GiB is still taken', async () => {
		const G = 'I4';
		const before = snapshotOf(sshRootDir);
		const over = await invokeIpc('explorer_upload_begin', { json: { root: sshUri, destDir: docsUri(), resolution: 'replace', totalBytes: LIMIT_BYTES + 1 } });
		fact(G, 'begin with 1 GiB + 1', { answer: over });
		judge(G, `totalBytes 1 GiB + 1: refused with “${OVER_LIMIT_MESSAGE}”`, !over.ok && (over.reason ?? '').includes(OVER_LIMIT_MESSAGE), { answer: over });
		if (over.ok) await invokeIpc('explorer_upload_finish', { json: { uploadId: over.value } });
		const huge = await invokeIpc('explorer_upload_begin', { json: { root: sshUri, destDir: docsUri(), resolution: 'replace', totalBytes: 8 * LIMIT_BYTES } });
		judge(G, 'totalBytes 8 GiB: refused', !huge.ok, { answer: huge });
		if (huge.ok) await invokeIpc('explorer_upload_finish', { json: { uploadId: huge.value } });
		judge(G, 'nothing was written under the root by the refused ones', snapshotOf(sshRootDir) === before, {});

		const exact = await invokeIpc('explorer_upload_begin', { json: { root: sshUri, destDir: docsUri(), resolution: 'replace', totalBytes: LIMIT_BYTES } });
		judge(G, 'totalBytes exactly 1 GiB: taken (an upload id)', exact.ok && exact.value !== null, { answer: exact });
		if (exact.ok) {
			const fin = await invokeIpc('explorer_upload_finish', { json: { uploadId: exact.value } });
			judge(G, 'that upload, finished with nothing sent, answered without an error and wrote nothing', fin.ok && snapshotOf(sshRootDir) === before, { answer: fin });
		}
	});

	it('I5: steps of an upload that is not open — one never begun, a finished one, a chunk without its id — are refused (“no longer open”) and write nothing', async () => {
		const G = 'I5';
		const before = snapshotOf(sshRootDir);
		const content: Content = { text: 'req121 I5\n' };
		const ids: Array<{ what: string; id: unknown }> = [
			{ what: 'an id never begun', id: 987654321 },
			...(firstUploadId !== null ? [{ what: 'I1’s finished upload', id: firstUploadId }] : []),
		];
		judge(G, 'I1’s upload id is there to try again', firstUploadId !== null, {});
		for (const { what, id } of ids) {
			const steps: Array<[string, InvokeSpec]> = [
				['explorer_upload_make_dir', { json: { uploadId: id, relPath: 'ghost-dir' } }],
				['explorer_upload_file_start', { json: { uploadId: id, relPath: 'ghost.txt' } }],
				['explorer_upload_chunk', { chunk: { content, at: 0, end: 10 }, headers: { [UPLOAD_ID_HEADER]: String(id) } }],
				['explorer_upload_file_end', { json: { uploadId: id } }],
				['explorer_upload_abort', { json: { uploadId: id } }],
				['explorer_upload_finish', { json: { uploadId: id } }],
			];
			for (const [cmd, spec] of steps) {
				const a = await invokeIpc(cmd, spec);
				judge(G, `${what}: ${cmd} is refused as not open`, !a.ok && NOT_OPEN.test(a.reason ?? ''), { answer: a });
			}
		}
		const bare = await invokeIpc('explorer_upload_chunk', { chunk: { content, at: 0, end: 10 } });
		judge(G, 'a chunk without the vellis-upload-id header is refused', !bare.ok, { answer: bare });
		judge(G, 'nothing was written under the root (no ghost-dir, no ghost.txt)', snapshotOf(sshRootDir) === before, {});
	});

	it('I6: another window cannot use this window’s open upload — its make_dir / chunk / finish with this upload’s id are refused, and this window’s upload still finishes', async () => {
		const G = 'I6';
		const before = snapshotOf(sshRootDir);
		const mine = await browser.getWindowHandle();
		const begin = await invokeIpc('explorer_upload_begin', { json: { root: sshUri, destDir: docsUri(), resolution: 'replace', totalBytes: 10 } });
		must(G, 'this window began an upload', begin.ok && begin.value !== null, { answer: begin });
		const handlesBefore = await browser.getWindowHandles();
		const opened = await invokeIpc('new_window', { json: { root: sshUri } });
		fact(G, 'new_window', { answer: opened, handlesBefore });
		let other: string | null = null;
		if (opened.ok) {
			const label = String(opened.value);
			const seen = await waitFor(() => browser.getWindowHandles(), (h) => h.includes(label), 20_000, 300);
			if (seen.ok) other = label;
		}
		if (other === null) {
			await invokeIpc('explorer_upload_finish', { json: { uploadId: begin.value } }).catch(() => undefined);
			environment(G, 'a second window did not open (new_window), so the upload cannot be tried from another window', { answer: opened, handles: await browser.getWindowHandles() });
		}
		const tries: PageAnswer[] = [];
		try {
			await browser.switchToWindow(other);
			const ready = await waitFor(() => browser.execute(() => typeof (window as unknown as { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__?.invoke), (t) => t === 'function', 30_000, 300);
			if (!ready.ok) environment(G, 'the second window’s page did not get the IPC within 30 s', { ready: ready.value });
			const id = begin.value;
			const make = await invokeIpc('explorer_upload_make_dir', { json: { uploadId: id, relPath: 'from-other-window' } });
			judge(G, 'from the other window: make_dir with this window’s upload id is refused as not open', !make.ok && NOT_OPEN.test(make.reason ?? ''), { answer: make });
			const start = await invokeIpc('explorer_upload_file_start', { json: { uploadId: id, relPath: 'from-other-window.txt' } });
			judge(G, 'from the other window: file_start is refused as not open', !start.ok && NOT_OPEN.test(start.reason ?? ''), { answer: start });
			const chunk = await invokeIpc('explorer_upload_chunk', { chunk: { content: { text: 'other\n' }, at: 0, end: 6 }, headers: { [UPLOAD_ID_HEADER]: String(id) } });
			judge(G, 'from the other window: a chunk with this window’s upload id is refused as not open', !chunk.ok && NOT_OPEN.test(chunk.reason ?? ''), { answer: chunk });
			const fin = await invokeIpc('explorer_upload_finish', { json: { uploadId: id } });
			judge(G, 'from the other window: finish with this window’s upload id is refused as not open (it does not close it)', !fin.ok && NOT_OPEN.test(fin.reason ?? ''), { answer: fin });
			tries.push(make, start, chunk, fin);
		} finally {
			await browser.switchToWindow(mine);
		}
		const mineFin = await invokeIpc('explorer_upload_finish', { json: { uploadId: begin.value } });
		judge(G, 'back in this window: its upload is still open and finishes without an error', mineFin.ok, { answer: mineFin });
		judge(G, 'nothing was written under the root (no from-other-window)', snapshotOf(sshRootDir) === before, { tries: tries.length });
	});

	it('S: the real ~/.ssh/known_hosts and ~/.ssh/config were not written', () => {
		const now = realSshFiles().map(statOf);
		judge('S', 'their size and mtime are unchanged (or they still do not exist)', JSON.stringify(now) === JSON.stringify(sshStatBefore), { before: sshStatBefore, after: now });
	});

	it('ipc verdict: every gate judged, none failed, none stopped by the environment', () => {
		verdict(['I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'S']);
	});
});
