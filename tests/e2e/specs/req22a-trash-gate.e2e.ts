import { browser, expect } from '@wdio/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	FACE_CONTENT,
	MD_FACE,
	appendToMdFace,
	deleteMdFaceTail,
	faceText,
	mdFaceText,
	replaceFaceText,
	assertEventRecorderWorks,
	assertIpcInterceptionWorks,
	clearCapturedIpc,
	clearEventRecord,
	clickExplorerRow,
	emitMenu,
	explorerHasRow,
	explorerNames,
	installEventRecorder,
	installGateRecorder,
	readCapturedIpc,
	readEventRecord,
	readGateRecord,
	removeEventRecorder,
	report,
	restoreGateRecorder,
	setIpcBlock,
	setIpcCapture,
	shot,
	trashDir,
	trashItem,
	waitForAppMounted,
	waitForExplorerRow,
	type CapturedIpc,
	type RecordedEvent,
} from '../gate-helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Requirement #22 追補a human gate (Issue #759, PR #760), driven on the webdriver
 * build (docs/requirements/req-22.md「追補a の人間ゲート」). The founder has
 * already confirmed, on another Mac with v0.5.3, that Finder's "Move to Trash"
 * closes a clean Markdown document and shows the removed banner on a dirty one;
 * this spec drives the rest.
 *
 * 要件92 第2段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」): 契約13 の 1
 * — 開いているファイルが消えたら「file was removed」の帯をそのタブに出し、タブは自動では閉じない。
 * clean な文書も閉じなくなった(帯の文言は "This file was deleted outside the app."・ボタンは Save / Close、
 * png など Viewer を通らない種類は `RemovedBanner` の Close だけ)。帯の Close がタブを閉じる(EmptyState へ)。
 * gate 1・2・4 の手順3 の「閉じる」の期待と、閉じ方の段取り(`closeAnyOpenDocument`)・gate 5 の文言を
 * それに合わせた。dirty の帯(gate 3・gate 4 の手順1・4)は 要件#48 追補g のまま。
 *
 *  gate 1  rename inside the same folder → a clean document stays open with
 *          the clean removed banner (契約13 の 1), once
 *  gate 2  a raster image (png) in the Trash → the image stays with the banner
 *          (Close only); the banner's Close closes the tab
 *  gate 3  dirty document → Trash → banner; "Put Back" → the removed banner
 *          goes; the edits and the unsaved badge stay, no conflict banner (要件74
 *          契約13 replaced AC-48-追g (d): the file that came back equals the base
 *          version, so the 3-way merge has nothing to take in and nothing that
 *          overlaps — a banner is only for an overlap); Trash again → the removed
 *          banner is back
 *  gate 4  dirty document → Trash → banner; Command + S writes the file at its
 *          path again → the banner goes; Trash again → the clean banner (the
 *          save made it clean, 要件#48 追補g 契約1 + 要件92 契約13 の 1: the tab
 *          stays); the banner's Close closes it; put back, reopened and edited →
 *          Trash → the dirty banner is back
 *  gate 5  the open document's parent folder is moved / put in the Trash →
 *          does the removed banner reach the document? (an observation, not a
 *          contract: the banner is fine, no banner is recorded for a separate
 *          Issue — req-22.md; 要件92 契約13 の 1 means the tab never closes by
 *          itself, so "closed" is no longer the question)
 *
 * Nothing is clicked in Finder. "Move to Trash" is the very call Finder makes,
 * `-[NSFileManager trashItemAtURL:resultingItemURL:error:]` (gate-helpers
 * `trashItem`), and on one volume it is a rename into `~/.Trash` — which is why
 * FSEvents carries no REMOVED flag and the hub has to notice the file is gone
 * (契約1). The spec checks that premise each time (fixture and `~/.Trash` on
 * one device; the item keeps its inode) and fails when it does not hold, so a
 * copy-and-delete Trash never passes for a rename. "Put Back" is the reverse
 * rename (`fs.renameSync` out of the Trash); a plain rename / move is
 * `fs.renameSync`.
 *
 * The Trash is the real user's: wdio keeps the real HOME (only the app runs in
 * the throwaway home). Every item this spec puts there is remembered by the
 * path NSFileManager reports and taken out again in `after()`.
 *
 * What is observed: the DOM (empty state / `h1` / the editing face = the ProseMirror
 * face of a Markdown file, 要件74 第2段, read through `mdFaceText` and made dirty by
 * typing into it with `appendToMdFace` / the unsaved badge / the two
 * banners `external-removed-banner` and `external-conflict-banner` (要件74 契約13;
 * the old `external-change-banner` went with the old editing) plus the merged
 * notice `external-merged-notice`, with their wording and button titles / the
 * image viewer), the Tauri events
 * `file_removed` / `file_changed` / `binary_file_changed` as the page receives
 * them (a second listener next to the app's own, gate-helpers
 * `installEventRecorder`), the IPC commands `open_document` /
 * `open_binary_document` / `save_document` with their args, dialogs (stubbed
 * and recorded), and the file system. All of it goes into the `[gate]` lines so
 * a red says what was on the screen and what had arrived.
 *
 * Waits: an event is given 10 s to show in the DOM (acceptance_req22a.rs waits
 * 5 s for the event alone; the UI adds IPC and rendering). "Does not happen"
 * is a 2 s quiet window after the operation, as in acceptance_req22a.rs.
 */

const fixtureBase = path.join(__dirname, '..', 'fixtures');
const startRoot = path.join(fixtureBase, 'start-root');
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const gateDir = path.join(startRoot, 'req22a-gate');
const REPORT = 'req22a-report.jsonl';
const BODY = 'article.viewer .markdown-body';

/** Gate fixtures (one file per gate so a failure never leaks into the next). */
const renameMe = path.join(gateDir, 'rename-me.md');
const renamed = path.join(gateDir, 'renamed.md');
const picture = path.join(gateDir, 'picture.png');
const restoreMe = path.join(gateDir, 'restore-me.md');
const resaveMe = path.join(gateDir, 'resave-me.md');
const parentTrash = path.join(gateDir, 'parent-trash');
const innerTrash = path.join(parentTrash, 'inner.md');
const parentMove = path.join(gateDir, 'parent-move');
const innerMove = path.join(parentMove, 'inner.md');
const movedParent = path.join(startRoot, 'req22a-moved-parent');
const closer = path.join(gateDir, 'closer.md');
/** Never opened, never moved: its row says "the gate folder is expanded". */
const keep = path.join(gateDir, 'keep.md');

const doc = (title: string) => `# ${title}\n\nA line that stays as it is on disk.\n`;
/**
 * What the gate types at the end of the last paragraph (要件74 第2段: the Markdown file is a
 * ProseMirror face from the moment it opens; typing goes into the paragraph, so no newline —
 * a newline typed into the face would split the block instead of ending a line).
 */
const EDIT = ' An edit the gate check typed and did not save.';
/**
 * The face's visible text for `doc(title)` with `edits` copies of EDIT appended: the heading
 * loses its `#`, the blocks are joined by `\n` (gate-helpers `mdFaceText`).
 */
const shown = (title: string, edits = 0) => `${title}\nA line that stays as it is on disk.${EDIT.repeat(edits)}`;
/**
 * The bytes Command + S writes for `doc(title)` + one EDIT (要件74 契約6: the untouched heading and the
 * gap are the original bytes; the touched paragraph is written back as its text; the file keeps its
 * final newline).
 */
const savedBytes = (title: string) => `# ${title}\n\nA line that stays as it is on disk.${EDIT}\n`;

/** The banners' wording (src/components/Viewer.svelte, 要件#48 追補g/h). */
const REMOVED_DIRTY = 'This file was deleted outside the app. Your edits have not been saved.';
const SAVE_TITLE_DIRTY = 'Save your edits to the file again';
/**
 * The clean banner (要件92 契約13 の 1: a clean document no longer closes; the same wording and
 * titles in src/components/Viewer.svelte and src/components/layout/RemovedBanner.svelte).
 */
const REMOVED_CLEAN = 'This file was deleted outside the app.';
const SAVE_TITLE_CLEAN = 'Save the file again';
const CLOSE_TITLE_CLEAN = 'Close the file';
const REMOVED_CLOSE = '[data-testid="external-removed-close"]';

/** The UI is given this long for an event to show (header comment). */
const ARRIVAL = 10_000;
/** "Does not happen" window after an operation (acceptance_req22a.rs QUIET_WINDOW). */
const QUIET = 2_000;

const uri = (p: string) => `file://${p}`;

/** Items this spec put in the Trash, by the path NSFileManager reported. */
const trashed: { original: string; inTrash: string; gate: string }[] = [];

// --- fixture -------------------------------------------------------------------

function buildFixture(): void {
	fs.rmSync(gateDir, { recursive: true, force: true });
	fs.mkdirSync(parentTrash, { recursive: true });
	fs.mkdirSync(parentMove, { recursive: true });
	fs.writeFileSync(renameMe, doc('Rename me'));
	// A real PNG from the repository (Tauri's 32×32 app icon): `file-type.ts`
	// lists png as an image, so the app opens it with `open_binary_document`.
	fs.copyFileSync(path.join(repoRoot, 'src-tauri', 'icons', '32x32.png'), picture);
	fs.writeFileSync(restoreMe, doc('Restore me'));
	fs.writeFileSync(resaveMe, doc('Resave me'));
	fs.writeFileSync(innerTrash, doc('Inner trash'));
	fs.writeFileSync(innerMove, doc('Inner move'));
	fs.writeFileSync(closer, doc('Closer'));
	fs.writeFileSync(keep, doc('Keep'));
}

// --- what the window shows -------------------------------------------------------

interface BannerView {
	present: boolean;
	text: string | null;
	saveTitle: string | null;
	closeTitle: string | null;
	buttons: string[];
}

interface View {
	emptyState: boolean;
	h1: string | null;
	editing: boolean;
	editorText: string | null;
	removed: BannerView;
	/** The conflict banner of 要件74 契約13 (`external-conflict-banner`: Keep My Edits / Use the File on Disk). */
	changed: { present: boolean; text: string | null; buttons: string[] };
	/** The notice of a merge that did not overlap (契約13, `external-merged-notice`). */
	merged: { present: boolean; text: string | null };
	image: { shown: boolean; alt: string | null; error: boolean };
}

async function view(): Promise<View> {
	return browser.execute(
		(body, cmContent, pmRoot) => {
			const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
			const removedEl = document.querySelector('[data-testid="external-removed-banner"]');
			const changedEl = document.querySelector('[data-testid="external-conflict-banner"]');
			const mergedEl = document.querySelector('[data-testid="external-merged-notice"]');
			const img = document.querySelector<HTMLImageElement>('article.image-viewer img.image');
			interface PMNodeLike {
				content: { size: number };
				textBetween(from: number, to: number, block?: string, leaf?: string): string;
			}
			return {
				emptyState: document.querySelector('.empty-state') !== null,
				h1: document.querySelector(`${body} h1`)?.textContent ?? null,
				// 要件74 第2段: the editor is the view. "editing" = the face is dirty (the unsaved badge, 契約3 (aj));
				// the text = the face's visible text (CodeMirror lines for a text file, the ProseMirror blocks for
				// Markdown — the same reading as gate-helpers `faceText` / `mdFaceText`).
				editing: document.querySelector('article.viewer [data-testid="unsaved-badge"]') !== null,
				editorText: (() => {
					const content = document.querySelector(cmContent);
					if (content) return Array.from(content.querySelectorAll('.cm-line')).map((l) => l.textContent ?? '').join('\n');
					const pm = document.querySelector(pmRoot) as (HTMLElement & { pmViewDesc?: { node?: PMNodeLike } }) | null;
					if (!pm) return null;
					const node = pm.pmViewDesc?.node;
					if (node && typeof node.textBetween === 'function') return node.textBetween(0, node.content.size, '\n', ' ');
					return Array.from(pm.children).map((c) => c.textContent ?? '').join('\n');
				})(),
			removed: {
				present: removedEl !== null,
				text: text(removedEl?.querySelector('.external-change-text') ?? null),
				saveTitle: removedEl?.querySelector('[data-testid="external-removed-save"]')?.getAttribute('title') ?? null,
				closeTitle: removedEl?.querySelector('[data-testid="external-removed-close"]')?.getAttribute('title') ?? null,
				buttons: Array.from(removedEl?.querySelectorAll('button') ?? []).map((b) => text(b) ?? ''),
			},
			changed: {
				present: changedEl !== null,
				text: text(changedEl?.querySelector('.external-change-text') ?? null),
				buttons: Array.from(changedEl?.querySelectorAll('button') ?? []).map((b) => text(b) ?? ''),
			},
			merged: { present: mergedEl !== null, text: text(mergedEl) },
				image: {
					shown: img !== null,
					alt: img?.getAttribute('alt') ?? null,
					error: document.querySelector('article.image-viewer .image-error') !== null,
				},
			};
		},
		BODY,
		FACE_CONTENT,
		MD_FACE,
	);
}

/** Poll `check` until it holds or `timeout` passes; never throws (evidence is reported either way). */
async function pollUntil(check: () => Promise<boolean>, timeout: number): Promise<{ ok: boolean; ms: number }> {
	const t0 = Date.now();
	for (;;) {
		if (await check()) return { ok: true, ms: Date.now() - t0 };
		if (Date.now() - t0 >= timeout) return { ok: false, ms: Date.now() - t0 };
		await browser.pause(200);
	}
}

// --- the events, filtered -------------------------------------------------------

const payloadUri = (e: RecordedEvent) => (e.payload as { uri?: string } | null)?.uri ?? null;

/** Events of `uri` seen since `sinceMs` (page clock = spec clock), by name. */
function eventsFor(all: RecordedEvent[], target: string, sinceMs: number) {
	const mine = all.filter((e) => e.at >= sinceMs && payloadUri(e) === uri(target));
	const count = (name: string) => mine.filter((e) => e.event === name).length;
	return {
		fileRemoved: count('file_removed'),
		fileChanged: count('file_changed'),
		binaryFileChanged: count('binary_file_changed'),
		sequence: mine.map((e) => `${e.event}@+${e.at - sinceMs}ms`),
	};
}

/** `open_document` / `open_binary_document` request URIs captured since the last clear. */
function openedUris(captured: CapturedIpc[]): string[] {
	return captured
		.filter((c) => c.cmd === 'open_document' || c.cmd === 'open_binary_document')
		.map((c) => (c.args as { uri?: string } | null)?.uri ?? '?');
}

/**
 * Wait until the recorded events have been quiet for `quietMs`, counted from
 * the later of the call (`t0`) and the newest recorded event (any uri): at
 * least `quietMs` always passes, and an event arriving meanwhile restarts the
 * count. Counting from `t0` matters because the notification this guards
 * against (Issue #770) arrives ~1.1-1.2 s after the put back, while the
 * newest event on record at the call is the *earlier* Trash move's
 * `file_removed` (nothing `file_*` is emitted by the reopen or the typing) —
 * measured from that alone, the wait would return at once and miss it.
 * Gives up after `timeout` and says so (`settled: false`) rather than
 * throwing — the gate's own assertions then judge what arrived. Used before
 * clearing the logs for a step that expects no `file_changed`: a late
 * notification of an earlier operation (the put back of the same file) would
 * otherwise land after the clear and be counted against the step. `e.at` is
 * the page's `Date.now()`, `t0` the spec's: one machine, one epoch clock.
 */
async function waitForEventsQuiet(quietMs = QUIET, timeout = ARRIVAL): Promise<{ settled: boolean; ms: number; late: string[] }> {
	const t0 = Date.now();
	const seen = new Set<number>();
	const late: string[] = [];
	for (;;) {
		const all = await readEventRecord();
		for (const e of all) {
			if (!seen.has(e.seq)) {
				seen.add(e.seq);
				late.push(`${e.event}:${payloadUri(e) ?? JSON.stringify(e.payload)}@${e.at - t0}ms`);
			}
		}
		const newest = all.reduce((m, e) => Math.max(m, e.at), 0);
		const since = Math.max(newest, t0);
		if (Date.now() - since >= quietMs) return { settled: true, ms: Date.now() - t0, late };
		if (Date.now() - t0 >= timeout) return { settled: false, ms: Date.now() - t0, late };
		await browser.pause(200);
	}
}

async function clearLogs(): Promise<void> {
	await browser.execute(() => {
		const r = (window as unknown as { __gate?: { ipc: string[]; dialogs: string[] } }).__gate;
		if (r) {
			r.ipc = [];
			r.dialogs = [];
		}
	});
	await clearCapturedIpc();
	await clearEventRecord();
}

/** Everything a gate wants in its `[gate]` line at a given moment. */
async function evidence(target: string, sinceMs: number) {
	const all = await readEventRecord();
	const rec = await readGateRecord();
	return {
		view: await view(),
		events: eventsFor(all, target, sinceMs),
		otherEvents: all
			.filter((e) => e.at >= sinceMs && payloadUri(e) !== uri(target))
			.map((e) => `${e.event}:${payloadUri(e) ?? JSON.stringify(e.payload)}@+${e.at - sinceMs}ms`),
		opened: openedUris(await readCapturedIpc()),
		dialogs: rec.dialogs,
		onDisk: fs.existsSync(target),
	};
}

// --- Trash, Put Back -------------------------------------------------------------

interface TrashOutcome {
	original: string;
	inTrash: string;
	/** The fixture and `~/.Trash` are on one device (st_dev). */
	sameDevice: boolean;
	/** The item kept its inode: a rename, not a copy + delete. */
	sameInode: boolean;
	insideTrash: boolean;
	at: number;
	ms: number;
}

/**
 * Finder's "Move to Trash" on `target`, with the premise of 追補a checked and
 * recorded: a same-volume rename into `~/.Trash`. Throws when the premise does
 * not hold (then nothing about the product can be concluded from what follows).
 */
function moveToTrash(target: string, gate: string): TrashOutcome {
	const before = fs.statSync(target);
	const trashStat = fs.statSync(trashDir());
	const t0 = Date.now();
	const inTrash = trashItem(target);
	const ms = Date.now() - t0;
	trashed.push({ original: target, inTrash, gate });
	const after = fs.statSync(inTrash);
	const outcome: TrashOutcome = {
		original: target,
		inTrash,
		sameDevice: before.dev === trashStat.dev,
		sameInode: before.ino === after.ino && before.dev === after.dev,
		insideTrash: inTrash.startsWith(trashDir() + path.sep),
		at: t0,
		ms,
	};
	report(REPORT, { gate, step: 'move-to-trash', ...outcome });
	if (!outcome.sameDevice || !outcome.sameInode || !outcome.insideTrash) {
		throw new Error(`"Move to Trash" was not a same-volume rename into ~/.Trash: ${JSON.stringify(outcome)}`);
	}
	return outcome;
}

/** Finder's "Put Back": the reverse rename out of the Trash. */
function putBack(item: TrashOutcome): number {
	fs.renameSync(item.inTrash, item.original);
	const i = trashed.findIndex((t) => t.inTrash === item.inTrash);
	if (i >= 0) trashed.splice(i, 1);
	return Date.now();
}

/**
 * Take out of the Trash everything this spec put there: rename each item into a
 * bin under start-root (same volume as the Trash, checked in `before()`; a
 * plain process may not list `~/.Trash`, but a rename by path works), then
 * delete the bin. `fs.rmSync` on the Trash path is the fallback.
 */
function emptyOwnTrash(): { removed: string[]; failed: string[] } {
	const removed: string[] = [];
	const failed: string[] = [];
	const bin = fs.mkdtempSync(path.join(startRoot, 'req22a-trash-return-'));
	for (const t of trashed.splice(0)) {
		try {
			if (!fs.existsSync(t.inTrash)) continue;
			const back = path.join(bin, `${removed.length + failed.length}-${path.basename(t.inTrash)}`);
			try {
				fs.renameSync(t.inTrash, back);
			} catch {
				fs.rmSync(t.inTrash, { recursive: true, force: true });
			}
			removed.push(t.inTrash);
		} catch (err) {
			failed.push(`${t.inTrash}: ${String(err)}`);
		}
	}
	fs.rmSync(bin, { recursive: true, force: true });
	return { removed, failed };
}

// --- driving the app -----------------------------------------------------------

async function ensureGateDirExpanded(): Promise<void> {
	if (await explorerHasRow(uri(keep))) return;
	await waitForExplorerRow(uri(gateDir), { timeout: 30_000, nudgeDir: startRoot, nudgePrefix: 'req22a' });
	await clickExplorerRow(uri(gateDir));
	await waitForExplorerRow(uri(keep), { timeout: 15_000 });
}

async function expandFolder(dir: string, child: string): Promise<void> {
	await ensureGateDirExpanded();
	if (await explorerHasRow(uri(child))) return;
	await clickExplorerRow(uri(dir));
	await waitForExplorerRow(uri(child), { timeout: 15_000 });
}

/** Open a Markdown fixture from the tree and wait for its heading. */
async function openMarkdown(file: string, title: string): Promise<void> {
	await clickExplorerRow(uri(file));
	await browser.waitUntil(async () => (await view()).h1 === title, {
		timeout: 15_000,
		timeoutMsg: `${path.basename(file)} did not open (view: ${JSON.stringify(await view())})`,
	});
}

/**
 * 要件74 第2段: a Markdown file is a ProseMirror face from the moment it opens — append EDIT to its last
 * paragraph so the document is dirty (no Edit ▸ Edit any more). The 2026-11-17 rewrite waited for the
 * CodeMirror face here, which a Markdown fixture never shows (the CI run 45354850519 failed on exactly that).
 */
async function enterEditAndType(): Promise<void> {
	await browser.waitUntil(async () => (await mdFaceText()) !== null, {
		timeout: 5_000,
		timeoutMsg: `the ProseMirror face did not come up (view: ${JSON.stringify(await view())})`,
	});
	expect(await appendToMdFace(EDIT)).toBe(true);
	await browser.waitUntil(async () => (await view()).editing, {
		timeout: 5_000,
		timeoutMsg: `the appended text did not make the face dirty (no unsaved badge; face: ${JSON.stringify(await mdFaceText())})`,
	});
}

/** Screenshot that must not fail a gate when the display is off (req-69 追補a). */
async function safeShot(name: string): Promise<string | null> {
	try {
		return await shot(name);
	} catch (e) {
		report(REPORT, { gate: 'shot-failed', name, error: String(e) });
		return null;
	}
}

/** Press the removed banner's Close (要件92 契約13 の 1: it closes the tab) and wait for the empty state. */
async function closeRemovedBanner(timeout = 5_000): Promise<{ ok: boolean; ms: number }> {
	await browser.execute((sel) => document.querySelector<HTMLButtonElement>(sel)?.click(), REMOVED_CLOSE);
	return pollUntil(async () => (await view()).emptyState, timeout);
}

/**
 * Leave no document open and nothing dirty, without a dialog: the removed banner's
 * Close (要件92 契約13 の 1: `workspace.close` of the tab), else take the typed EDITs
 * back out of the face so it is clean again (the badge goes), else open `closer.md`,
 * delete it and press the banner's Close. 要件92 第2段で改めた(2026-11-30 由谷承認・
 * 契約13 の 1): a clean document no longer closes on `file_removed`, so the last
 * resort goes through the banner too. `plugin:dialog|message` is blocked meanwhile
 * so an unexpected ask can never leave a native sheet on the window.
 */
async function closeAnyOpenDocument(): Promise<Record<string, unknown>> {
	const steps: string[] = [];
	await setIpcBlock(['plugin:dialog|message']);
	try {
		let v = await view();
		if (v.emptyState) return { steps };
		if (v.removed.present) {
			steps.push('removed-banner-close');
			if ((await closeRemovedBanner()).ok) return { steps };
			v = await view();
		}
		if (v.editing) {
			// 要件74 第2段: the face holds the fixture text plus one or more EDITs (enterEditAndType); take them out
			// again so nothing is dirty (no Done Editing any more — the face is the view). A CodeMirror face (not
			// expected here: every fixture is Markdown) gets its whole text put back instead.
			const source = v.editorText ?? '';
			let edits = 0;
			while (source.endsWith(EDIT.repeat(edits + 1))) edits++;
			if ((await faceText()) !== null) {
				if (edits > 0) await replaceFaceText(source.slice(0, -EDIT.length * edits));
				steps.push('revert-cm-face');
			} else {
				if (edits > 0) await deleteMdFaceTail(EDIT.length * edits);
				steps.push(`revert-md-face:${edits}`);
			}
			await pollUntil(async () => !(await view()).editing, 5_000);
			v = await view();
			if (v.emptyState) return { steps };
		}
		// 要件92 契約13 の 1: a clean document shows the banner when its file goes (it does not close) —
		// open closer.md, delete it, wait for the banner, press its Close.
		if (!fs.existsSync(closer)) fs.writeFileSync(closer, doc('Closer'));
		await ensureGateDirExpanded();
		await openMarkdown(closer, 'Closer');
		fs.rmSync(closer, { force: true });
		steps.push('closer-deleted');
		const bannered = await pollUntil(async () => (await view()).removed.present, ARRIVAL);
		if (!bannered.ok) return { steps, bannered: false, view: await view() };
		steps.push('closer-banner-close');
		const closed = await closeRemovedBanner();
		return { steps, bannered: true, closed: closed.ok, view: closed.ok ? undefined : await view() };
	} finally {
		await setIpcBlock([]);
	}
}

// --- the gates -------------------------------------------------------------------

describe('Requirement #22 追補a human gate (rename / Move to Trash / Put Back / Command + S / parent folder)', () => {
	before(async function () {
		this.timeout(120_000);
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcCapture(['open_document', 'open_binary_document', 'save_document']);
		await installEventRecorder(['file_removed', 'file_changed', 'binary_file_changed']);
		await assertEventRecorderWorks();
		await browser.waitUntil(
			async () => browser.execute(() => document.querySelectorAll('.explorer-item').length > 0),
			{ timeout: 30_000, timeoutMsg: 'explorer never showed the initial listing' },
		);
		buildFixture();
		await ensureGateDirExpanded();
		const trashStat = fs.statSync(trashDir());
		const fixtureStat = fs.statSync(gateDir);
		report(REPORT, {
			gate: 'env',
			user: os.userInfo().username,
			trashDir: trashDir(),
			trashDev: trashStat.dev,
			fixtureDev: fixtureStat.dev,
			sameDevice: trashStat.dev === fixtureStat.dev,
			appHome: process.env.VELLIS_E2E_APP_HOME ?? null,
		});
		// 追補a is about a same-volume rename: the Trash must be on the fixture's volume.
		expect(trashStat.dev).toBe(fixtureStat.dev);
	});

	afterEach(async function () {
		this.timeout(60_000);
		const problems: Record<string, unknown> = {};
		try {
			const r = await closeAnyOpenDocument();
			if (r.steps && (r.steps as string[]).length > 0) problems.closeDocument = r;
		} catch (err) {
			problems.closeDocument = String(err);
		}
		if (Object.keys(problems).length > 0) report(REPORT, { gate: '22a-after-each', ...problems });
	});

	after(async function () {
		this.timeout(60_000);
		const teardown: Record<string, unknown> = {};
		try {
			teardown.dialogs = (await readGateRecord()).dialogs;
			await removeEventRecorder();
			await restoreGateRecorder();
		} catch (err) {
			teardown.page = String(err);
		}
		teardown.trash = emptyOwnTrash();
		fs.rmSync(gateDir, { recursive: true, force: true });
		fs.rmSync(movedParent, { recursive: true, force: true });
		for (const name of fs.readdirSync(startRoot)) {
			if (name.startsWith('req22a-')) fs.rmSync(path.join(startRoot, name), { recursive: true, force: true });
		}
		report(REPORT, { gate: 'teardown', ...teardown });
		if ((teardown.trash as { failed: string[] }).failed.length > 0) {
			throw new Error(`items this spec put in the Trash could not be taken out: ${JSON.stringify(teardown.trash)}`);
		}
	});

	// 要件92 第2段で改めた(2026-11-30 由谷承認・契約13 の 1): the clean document used to close on `file_removed`;
	// now it stays open with the clean banner (Save / Close) and the tab is not closed by itself.
	it('gate 1: rename inside the same folder → the clean document stays open with the removed banner (要件92 契約13 の 1), once, and the new name is not followed', async function () {
		this.timeout(120_000);
		await ensureGateDirExpanded();
		await openMarkdown(renameMe, 'Rename me');
		await clearLogs();
		await safeShot('req22a-gate1-before-rename');

		const at = Date.now();
		fs.renameSync(renameMe, renamed);
		const bannered = await pollUntil(async () => (await view()).removed.present, ARRIVAL);
		await browser.pause(QUIET);
		const ev = await evidence(renameMe, at);
		const rows = await explorerNames();
		await safeShot('req22a-gate1-after-rename');
		report(REPORT, { gate: '22a-1', bannered, rows, ...ev });

		// 契約1: the rename is a removal — `file_removed` once; 要件92 契約13 の 1: the banner, the document stays.
		expect(bannered.ok).toBe(true);
		expect(ev.view.emptyState).toBe(false);
		expect(ev.view.h1).toBe('Rename me');
		expect(ev.view.editing).toBe(false);
		expect(ev.view.removed.present).toBe(true);
		expect(ev.view.removed.text).toBe(REMOVED_CLEAN);
		expect(ev.view.removed.buttons).toEqual(['Save', 'Close']);
		expect(ev.view.removed.saveTitle).toBe(SAVE_TITLE_CLEAN);
		expect(ev.view.removed.closeTitle).toBe(CLOSE_TITLE_CLEAN);
		expect(ev.events.fileRemoved).toBe(1);
		// 契約3: no re-read of the vanished path (no `file_changed` for it).
		expect(ev.events.fileChanged).toBe(0);
		// 契約2: the new name is not opened.
		expect(ev.opened).toEqual([]);
		expect(ev.dialogs).toEqual([]);
		// 契約5: the folder listing itself follows the rename (要件#18).
		const listed = await pollUntil(
			async () => (await explorerHasRow(uri(renamed))) && !(await explorerHasRow(uri(renameMe))),
			ARRIVAL,
		);
		report(REPORT, { gate: '22a-1-listing', listed, rows: await explorerNames() });
		expect(listed.ok).toBe(true);
	});

	// 要件92 第2段で改めた(2026-11-30 由谷承認・契約13 の 1): the image view used to close; now the image stays
	// under the `RemovedBanner` (Close only — a binary has nothing to write back), and the banner's Close closes the tab.
	it('gate 2: a raster image (png) put in the Trash → the image stays with the removed banner (要件92 契約13 の 1), once, with no binary_file_changed; the banner\'s Close closes it', async function () {
		this.timeout(120_000);
		await ensureGateDirExpanded();
		await clearLogs();
		await clickExplorerRow(uri(picture));
		await browser.waitUntil(async () => (await view()).image.shown && (await view()).image.alt === 'picture.png', {
			timeout: 15_000,
			timeoutMsg: `picture.png did not show in the image viewer (view: ${JSON.stringify(await view())})`,
		});
		const openedBefore = openedUris(await readCapturedIpc());
		const openCmds = (await readCapturedIpc()).map((c) => `${c.cmd}:${c.ok}`);
		await safeShot('req22a-gate2-before-trash');
		await clearLogs();

		const t = moveToTrash(picture, '22a-2');
		const bannered = await pollUntil(async () => (await view()).removed.present, ARRIVAL);
		await browser.pause(QUIET);
		const ev = await evidence(picture, t.at);
		await safeShot('req22a-gate2-after-trash');
		report(REPORT, { gate: '22a-2', openedBefore, openCmds, bannered, ...ev });

		// The image was opened through the binary session (要件#22) …
		expect(openedBefore).toEqual([uri(picture)]);
		expect(openCmds.some((c) => c.startsWith('open_binary_document:true'))).toBe(true);
		// … and 契約1: the Trash move raised `file_removed`, once; 要件92 契約13 の 1: the banner, the image stays.
		expect(bannered.ok).toBe(true);
		expect(ev.view.emptyState).toBe(false);
		expect(ev.view.image.shown).toBe(true);
		expect(ev.view.removed.present).toBe(true);
		expect(ev.view.removed.text).toBe(REMOVED_CLEAN);
		// `RemovedBanner` without onSave: no Save for a binary (nothing to write back).
		expect(ev.view.removed.buttons).toEqual(['Close']);
		expect(ev.view.removed.saveTitle).toBeNull();
		expect(ev.view.removed.closeTitle).toBe(CLOSE_TITLE_CLEAN);
		expect(ev.events.fileRemoved).toBe(1);
		// 契約3: no `binary_file_changed` for the vanished path.
		expect(ev.events.binaryFileChanged).toBe(0);
		expect(ev.opened).toEqual([]);
		expect(ev.dialogs).toEqual([]);

		// 要件92 契約13 の 1(実装の要点): the banner's Close closes the tab → the empty state, no dialog, nothing opened.
		const closed = await closeRemovedBanner();
		const afterClose = await view();
		report(REPORT, { gate: '22a-2-close', closed, view: afterClose, opened: openedUris(await readCapturedIpc()), dialogs: (await readGateRecord()).dialogs });
		expect(closed.ok).toBe(true);
		expect(afterClose.emptyState).toBe(true);
		expect(afterClose.image.shown).toBe(false);
		expect(afterClose.removed.present).toBe(false);
		expect(openedUris(await readCapturedIpc())).toEqual([]);
		expect((await readGateRecord()).dialogs).toEqual([]);
	});

	it('gate 3: dirty document → Trash → banner; Put Back → the banner goes, the edits stay, no conflict banner (要件74 契約13); Trash again → the banner is back', async function () {
		this.timeout(180_000);
		await ensureGateDirExpanded();
		await openMarkdown(restoreMe, 'Restore me');
		await enterEditAndType();
		expect((await view()).editorText).toBe(shown('Restore me', 1));
		await clearLogs();

		// 1. Trash → the removed banner (要件#48 追補g), document and edits kept.
		const t1 = moveToTrash(restoreMe, '22a-3');
		const shown1 = await pollUntil(async () => (await view()).removed.present, ARRIVAL);
		await browser.pause(QUIET);
		const a = await evidence(restoreMe, t1.at);
		await safeShot('req22a-gate3-a-trashed');
		report(REPORT, { gate: '22a-3-a-trashed', shown: shown1, ...a });
		expect(shown1.ok).toBe(true);
		expect(a.view.removed.present).toBe(true);
		expect(a.view.removed.text).toBe(REMOVED_DIRTY);
		expect(a.view.removed.buttons).toEqual(['Save', 'Close']);
		expect(a.view.removed.saveTitle).toBe(SAVE_TITLE_DIRTY);
		expect(a.view.editing).toBe(true);
		expect(a.view.editorText).toBe(shown('Restore me', 1));
		expect(a.view.emptyState).toBe(false);
		expect(a.events.fileRemoved).toBe(1);
		expect(a.events.fileChanged).toBe(0);
		expect(a.dialogs).toEqual([]);

		// 2. Put Back → 人間ゲート: 帯が消える. The file is back at its path with the
		//    original text. AC-48-追g (d) (the external-change banner takes the removed
		//    banner's place) was revised by 要件74 契約13: an external change on a dirty
		//    document is a 3-way merge of base / buffer / disk — what came back *is*
		//    the base version, so there is nothing to take in and nothing overlaps,
		//    and a banner is only for an overlap. So: the removed banner goes, no
		//    conflict banner, the edits and the unsaved badge stay, the disk holds the
		//    base text (nothing was written). The merged notice is recorded, not
		//    judged (契約13 words it for a merge that took something in). The view at
		//    the moment the removed banner went (`viewWhenGone`) and the events that
		//    arrived are recorded.
		await clearLogs();
		const backAt = putBack(t1);
		const gone = await pollUntil(async () => !(await view()).removed.present, ARRIVAL);
		const bFirst = await view();
		await browser.pause(QUIET);
		const b = await evidence(restoreMe, backAt);
		const onDiskAfterPutBack = fs.existsSync(restoreMe) ? fs.readFileSync(restoreMe, 'utf8') : null;
		await safeShot('req22a-gate3-b-put-back');
		report(REPORT, { gate: '22a-3-b-put-back', gone, viewWhenGone: bFirst, onDiskIsBase: onDiskAfterPutBack === doc('Restore me'), ...b });
		expect(gone.ok).toBe(true);
		expect(b.view.removed.present).toBe(false);
		// 契約13: no overlap → no conflict banner (Keep My Edits / Use the File on Disk).
		expect(b.view.changed.present).toBe(false);
		expect(b.view.changed.buttons).toEqual([]);
		// The edits are still there and the document is still dirty (契約13: dirty のまま).
		expect(b.view.editing).toBe(true);
		expect(b.view.editorText).toBe(shown('Restore me', 1));
		expect(b.view.emptyState).toBe(false);
		expect(b.view.h1).toBe('Restore me');
		// The disk holds the base version: the put back wrote nothing, the app wrote nothing.
		expect(b.onDisk).toBe(true);
		expect(onDiskAfterPutBack).toBe(doc('Restore me'));
		expect(b.dialogs).toEqual([]);

		// 3. Trash again → the banner is back (the hub's `gone` was reset by the
		//    return; 契約3 counts one `file_removed` per move). The put back's own
		//    notifications must have stopped arriving before the logs are cleared,
		//    or a late one is counted against this move (Issue #770).
		const settled3 = await waitForEventsQuiet();
		report(REPORT, { gate: '22a-3-c-settle', ...settled3 });
		await clearLogs();
		const t2 = moveToTrash(restoreMe, '22a-3');
		const shown2 = await pollUntil(async () => (await view()).removed.present, ARRIVAL);
		await browser.pause(QUIET);
		const c = await evidence(restoreMe, t2.at);
		await safeShot('req22a-gate3-c-trashed-again');
		report(REPORT, { gate: '22a-3-c-trashed-again', shown: shown2, ...c });
		expect(shown2.ok).toBe(true);
		expect(c.view.removed.present).toBe(true);
		expect(c.view.removed.text).toBe(REMOVED_DIRTY);
		// 要件#48 追補h 契約1: never both banners at once.
		expect(c.view.changed.present).toBe(false);
		expect(c.view.editing).toBe(true);
		expect(c.view.editorText).toBe(shown('Restore me', 1));
		expect(c.events.fileRemoved).toBe(1);
		expect(c.events.fileChanged).toBe(0);
		expect(c.dialogs).toEqual([]);
	});

	// 要件92 第2段で改めた(2026-11-30 由谷承認・契約13 の 1): step 3 — the now clean document used to close on the second
	// Trash move; now it shows the clean banner and stays, and the spec presses the banner's Close before step 4.
	it('gate 4: dirty document → Trash → banner; Command + S writes it back → the banner goes; Trash again → the (now clean) document shows the clean banner (要件92 契約13 の 1), its Close closes it; put back, edited again → Trash → the dirty banner is back', async function () {
		this.timeout(180_000);
		await ensureGateDirExpanded();
		await openMarkdown(resaveMe, 'Resave me');
		await enterEditAndType();
		expect((await view()).editorText).toBe(shown('Resave me', 1));
		await clearLogs();

		// 1. Trash → the removed banner.
		const t1 = moveToTrash(resaveMe, '22a-4');
		const shown1 = await pollUntil(async () => (await view()).removed.present, ARRIVAL);
		await browser.pause(QUIET);
		const a = await evidence(resaveMe, t1.at);
		await safeShot('req22a-gate4-a-trashed');
		report(REPORT, { gate: '22a-4-a-trashed', shown: shown1, ...a });
		expect(shown1.ok).toBe(true);
		expect(a.view.removed.text).toBe(REMOVED_DIRTY);
		expect(a.view.editing).toBe(true);
		expect(a.events.fileRemoved).toBe(1);
		expect(a.onDisk).toBe(false);

		// 2. Command + S = File > Save: the same `menu_save` event the menu item
		//    emits (gate-helpers rule: menus are not clicked). 要件#48 追補i
		//    `shouldSaveOnCommand`: dirty + removed → `save_document` to the same
		//    uri; the banner goes on success and the file is back with the edits.
		await clearLogs();
		const saveAt = Date.now();
		await emitMenu('menu_save');
		const saved = await pollUntil(
			async () =>
				(await readCapturedIpc()).some((c) => c.cmd === 'save_document' && c.ok) && !(await view()).removed.present,
			ARRIVAL,
		);
		await browser.pause(QUIET);
		const b = await evidence(resaveMe, saveAt);
		const saveCalls = (await readCapturedIpc())
			.filter((c) => c.cmd === 'save_document')
			.map((c) => ({ ok: c.ok, args: c.args, error: c.ok ? null : c.body }));
		const onDisk = fs.existsSync(resaveMe) ? fs.readFileSync(resaveMe, 'utf8') : null;
		await safeShot('req22a-gate4-b-saved');
		report(REPORT, { gate: '22a-4-b-saved', route: 'menu_save event (File > Save = Command + S)', saved, saveCalls, onDiskIsEdited: onDisk === savedBytes('Resave me'), ...b });
		expect(saved.ok).toBe(true);
		expect(saveCalls.length).toBe(1);
		expect(saveCalls[0]!.ok).toBe(true);
		expect((saveCalls[0]!.args as { uri?: string } | null)?.uri).toBe(uri(resaveMe));
		expect(onDisk).toBe(savedBytes('Resave me'));
		expect(b.view.removed.present).toBe(false);
		// The save's own echo is not an external change (要件#48 契約⑥).
		expect(b.view.changed.present).toBe(false);
		// 要件74 契約14: the save makes the face clean — the unsaved badge goes (the text stays as typed).
		expect(b.view.editing).toBe(false);
		expect(b.view.editorText).toBe(shown('Resave me', 1));
		expect(b.events.fileRemoved).toBe(0);
		expect(b.dialogs).toEqual([]);

		// 3. Trash again → the clean banner. The save (`markSaved`) made the
		//    buffer equal the document, so it is clean (要件#48 追補g 契約1: the
		//    clean wording, no "unsaved" sentence); 要件92 契約13 の 1: the tab stays
		//    (a clean document no longer closes). The hub — its `gone` reset by
		//    the save's own write — announces this second disappearance again
		//    (追補a 契約3: one `file_removed` per move).
		await clearLogs();
		const t2 = moveToTrash(resaveMe, '22a-4');
		const bannered3 = await pollUntil(async () => (await view()).removed.present, ARRIVAL);
		await browser.pause(QUIET);
		const c = await evidence(resaveMe, t2.at);
		await safeShot('req22a-gate4-c-trashed-again-clean-banner');
		report(REPORT, { gate: '22a-4-c-trashed-again', bannered: bannered3, ...c });
		expect(bannered3.ok).toBe(true);
		expect(c.view.emptyState).toBe(false);
		expect(c.view.h1).toBe('Resave me');
		expect(c.view.editing).toBe(false);
		expect(c.view.removed.present).toBe(true);
		expect(c.view.removed.text).toBe(REMOVED_CLEAN);
		expect(c.view.removed.saveTitle).toBe(SAVE_TITLE_CLEAN);
		expect(c.view.removed.buttons).toEqual(['Save', 'Close']);
		expect(c.view.changed.present).toBe(false);
		expect(c.events.fileRemoved).toBe(1);
		expect(c.events.fileChanged).toBe(0);
		expect(c.opened).toEqual([]);
		expect(c.dialogs).toEqual([]);

		//    Close the tab through the banner (要件92 契約13 の 1) so step 4 reopens from the tree.
		const closed3 = await closeRemovedBanner();
		report(REPORT, { gate: '22a-4-c-banner-close', closed: closed3, view: await view() });
		expect(closed3.ok).toBe(true);
		expect((await view()).emptyState).toBe(true);

		// 4. The dirty banner once more, from a file at its path: the file the save
		//    wrote (now in the Trash after step 3) is *put back* — no new fixture —
		//    so what is reopened is exactly what Command + S wrote. Reopen (the tab
		//    was closed through the banner at the end of step 3), edit again, Trash
		//    → the dirty banner.
		const backAt = putBack(t2);
		const putBackContent = fs.readFileSync(resaveMe, 'utf8');
		report(REPORT, { gate: '22a-4-d-put-back', how: 'put back the saved file from the Trash (fs.renameSync), then reopen', backAt, onDiskIsSavedContent: putBackContent === savedBytes('Resave me') });
		expect(putBackContent).toBe(savedBytes('Resave me'));
		await ensureGateDirExpanded();
		await waitForExplorerRow(uri(resaveMe), { timeout: ARRIVAL });
		await openMarkdown(resaveMe, 'Resave me');
		await enterEditAndType();
		expect((await view()).editorText).toBe(shown('Resave me', 2));
		// The put back's notification can reach the reopened document's watch
		// late and be recorded as a `file_changed` after the clear below (Issue
		// #770). The recorder sees `file_*` events only for an open document, so
		// the quiet is checked here, once the file is watched again, not before
		// the reopen.
		const settled4 = await waitForEventsQuiet();
		report(REPORT, { gate: '22a-4-d-settle', ...settled4 });
		await clearLogs();
		const t3 = moveToTrash(resaveMe, '22a-4');
		const shown3 = await pollUntil(async () => (await view()).removed.present, ARRIVAL);
		await browser.pause(QUIET);
		const d = await evidence(resaveMe, t3.at);
		await safeShot('req22a-gate4-d-trashed-dirty-again');
		report(REPORT, { gate: '22a-4-d-trashed-dirty-again', shown: shown3, ...d });
		expect(shown3.ok).toBe(true);
		expect(d.view.removed.present).toBe(true);
		expect(d.view.removed.text).toBe(REMOVED_DIRTY);
		expect(d.view.removed.saveTitle).toBe(SAVE_TITLE_DIRTY);
		expect(d.view.removed.buttons).toEqual(['Save', 'Close']);
		expect(d.view.changed.present).toBe(false);
		expect(d.view.editing).toBe(true);
		expect(d.view.editorText).toBe(shown('Resave me', 2));
		expect(d.view.emptyState).toBe(false);
		expect(d.events.fileRemoved).toBe(1);
		expect(d.events.fileChanged).toBe(0);
		expect(d.dialogs).toEqual([]);
	});

	// Gate 5 is an observation (req-22.md: no machine test covers it; the banner is
	// fine, no banner goes to a separate Issue). It fails only when the harness
	// could not run the scenario; `bannered` in the `[gate]` line is the answer.
	// 要件92 第2段で改めた(2026-11-30 由谷承認・契約13 の 1): the question used to be
	// "does the document close?"; a tab never closes by itself now, so what is
	// observed is whether `file_removed` reaches the document and the banner shows.
	for (const c of [
		{ gate: '22a-5-trash', parent: parentTrash, inner: innerTrash, title: 'Inner trash', how: 'Move to Trash' },
		{ gate: '22a-5-move', parent: parentMove, inner: innerMove, title: 'Inner move', how: 'rename to another folder' },
	] as const) {
		it(`gate 5 (${c.how}): the open document's parent folder goes → does the removed banner reach the document? (observed, recorded; 要件92 契約13 の 1)`, async function () {
			this.timeout(120_000);
			await expandFolder(c.parent, c.inner);
			await openMarkdown(c.inner, c.title);
			await clearLogs();
			await safeShot(`${c.gate}-before`);

			let at: number;
			if (c.how === 'Move to Trash') {
				at = moveToTrash(c.parent, c.gate).at;
			} else {
				at = Date.now();
				fs.renameSync(c.parent, movedParent);
			}
			const bannered = await pollUntil(async () => (await view()).removed.present, ARRIVAL);
			await browser.pause(QUIET);
			const ev = await evidence(c.inner, at);
			const parentRowGone = await pollUntil(async () => !(await explorerHasRow(uri(c.parent))), 5_000);
			await safeShot(`${c.gate}-after`);
			report(REPORT, {
				gate: c.gate,
				how: c.how,
				observation: bannered.ok
					? 'removed banner shown (the tab stays, 要件92 契約13 の 1)'
					: 'no removed banner — the document shows as before (record for a separate Issue)',
				bannered,
				parentRowGone,
				...ev,
			});
			// Harness checks only: the folder did go, nothing was opened, no dialog.
			expect(fs.existsSync(c.inner)).toBe(false);
			expect(ev.opened).toEqual([]);
			expect(ev.dialogs).toEqual([]);
			// 要件92 契約13 の 1: whatever reached the document, the tab is not closed by itself.
			expect(ev.view.emptyState).toBe(false);
			// When the banner did show, it came the 追補a way: one `file_removed`, no re-read, the clean wording.
			if (bannered.ok) {
				expect(ev.view.removed.text).toBe(REMOVED_CLEAN);
				expect(ev.events.fileRemoved).toBe(1);
				expect(ev.events.fileChanged).toBe(0);
			}
		});
	}

	it('no dialog was raised by any of the gates', async () => {
		const rec = await readGateRecord();
		report(REPORT, { gate: '22a-dialogs', dialogs: rec.dialogs });
		expect(rec.dialogs).toEqual([]);
	});
});
