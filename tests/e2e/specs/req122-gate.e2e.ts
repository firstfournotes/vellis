import { browser } from '@wdio/globals';
import fs from 'node:fs';
import path from 'node:path';
import { invokeFromPage, report, shot, waitForAppMounted } from '../gate-helpers';

/**
 * 要件122 ステージ1 AC-122-10 (Agents の窓で、各セッションの行の下に、その中で動いているサブエージェントを出す) — checked on
 * the live Agents window of a webdriver build on a real screen (the unit tests are `src-tauri/tests/acceptance_req122.rs`
 * and `src/components/agents/AgentsWindowView.req122.wiring.test.ts`).
 *
 * The real Claude Code is not run here, for two facts: the gate's app runs in a throwaway home, so it never reads the
 * user's real ~/.claude; and running real subagents would mean the network and paid usage. The real records are put
 * through the product's reader instead, read only, by the ignored cargo test
 * `src-tauri/tests/acceptance_req122_real_records.rs` (`cargo test --test acceptance_req122_real_records -- --ignored`).
 * Here req122-fixtures.sh writes, in the throwaway home, the files Claude Code leaves for its subagents, in the same
 * shape (docs/requirements/req-122.md 前提: `~/.claude/projects/<cwd as a name>/<sessionId>/subagents/agent-<id>.meta.json`
 * and `agent-<id>.jsonl`; a team member as the real ones are: agentType = name, spawnDepth 0, taskKind
 * in_process_teammate, the role only in customAgentType / spawnedAgentType, never `finished`), and gives the fake
 * `claude` a list with that session (idle) and one without subagents. This
 * spec then changes those files the way Claude Code does: a meta.json rewritten with `"finished": true` (a new file
 * renamed over the old one), and — instead of waiting 3 minutes — the meta.json's modification time set back.
 *
 * The app, its throwaway home and the fake `claude` are those of `run-gate-spec.sh req94s2b main`; nothing of the user's
 * is touched (no real Claude Code, no ~/.claude of the user's — CLAUDE_CONFIG_DIR is unset for the app —, no tmux
 * server, no network). No real input: the open / folded marks are pressed by webdriver clicks.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req122-report.jsonl`; `pass` true / false, a
 * line without `pass` is a fact):
 *   - G0  the Agents window opens
 *   - L   under r122-parent's row: the 4 subagent lines, each with its type, description, short model name and (the
 *         team member) its team name — the member's name and type are the same word, its customAgentType (loop-item)
 *         is not shown —; the test-writer nested under the loop-item; directly under the session the loop-item, the team
 *         member and the long one (start time, oldest first); all running. The parent row is Working although its session is idle (契約7); it has the
 *         open mark (∨, aria-expanded true). r122-quiet (no subagents) is Idle, has no mark but its space, and no list.
 *         No `+N` button (agent-children-toggle) anywhere (契約5)
 *   - W   AC-122-6 at the window's default width (440 px; not changed): on every line the elapsed time's right edge is
 *         inside the parent row's <li> (the card), the model name is whole (not cut) and inside it too, and the long
 *         description (44 characters) is cut (scrollWidth > clientWidth) on one line. Again after F (with a faded line)
 *   - T   webdriver clicks on the parent's mark: folded (the lines go, `· 4 subagents` after the name, aria-expanded
 *         false, still Working), then open again (the lines and no count). On the loop-item's mark: the test-writer's
 *         line goes and comes back. The row is not selected by a click on a mark (契約5: not a press of the row)
 *   - F   the loop-item's meta.json is rewritten with `"finished": true`: within 30 s its line is finished (data-state,
 *         drawn faded: computed opacity < 1) and comes after the running team member and long one (契約5: running, then
 *         finished); the
 *         test-writer is still running and shown; the parent still Working
 *   - G   the finished meta.json's time is set 150 s back: the line is still there 6 s later (two lists); set 4 min
 *         back: gone within 30 s (契約4: 3 minutes after it finished). The team member and the long one are still shown
 *   - S   the running ones' conversation records (jsonl) are set 31 min back: their lines turn "stalled?" (data-state
 *         stalled) within 30 s and the parent, with none running, is Idle again (契約3・7)
 *   - screenshots after L, T (folded), F and S
 *   - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Build and run (no screen lock):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate122
 *   export VELLIS_GATE_BIN=<out>/vellis-gate122 VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req122
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`.) Runs only under that script (VELLIS_GATE_DEVICE=1);
 * self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const FX_HOME = process.env.VELLIS_GATE_REQ94S2B_HOME ?? '';
const REPORT = 'req122-report.jsonl';
const AGENTS_LABEL = 'agents';
/** Two lists of the window are 2 s apart: a change in the files shows within a few of them. */
const CHANGE_TIMEOUT_MS = 30_000;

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

// --- the fixtures --------------------------------------------------------------------------------

interface ExpectSub {
	id: string;
	agent_type: string;
	description: string;
	model: string;
	team: string | null;
	parent: string | null;
	role: 'plain' | 'nested' | 'member' | 'long';
	custom_agent_type?: string;
}
interface Expect {
	home: string;
	project: string;
	subagents_dir: string;
	parent: { name: string; session_id: string };
	quiet: { name: string; session_id: string };
	subagents: ExpectSub[];
}
function readExpect(): Expect {
	return JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req94s2b', 'req122-expect.json'), 'utf8')) as Expect;
}
const metaPath = (ex: Expect, id: string) => path.join(ex.subagents_dir, `agent-${id}.meta.json`);
const jsonlPath = (ex: Expect, id: string) => path.join(ex.subagents_dir, `agent-${id}.jsonl`);

/** Claude Code's way: the meta.json written again with `"finished": true` (a new file renamed over the old one). */
function finish(ex: Expect, id: string): void {
	const file = metaPath(ex, id);
	const meta = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
	meta.finished = true;
	fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(meta)}\n`);
	fs.renameSync(`${file}.tmp`, file);
}
/** Set a file's access and modification time `ago` ms back from now. */
function setBack(file: string, ago: number): number {
	const t = new Date(Date.now() - ago);
	fs.utimesSync(file, t, t);
	return fs.statSync(file).mtimeMs;
}

// --- the Agents window ---------------------------------------------------------------------------

async function openAgentsWindow(gate: string): Promise<boolean> {
	const shown = await invokeFromPage<null>('agents_show_window');
	fact(gate, 'agents_show_window from the document window', { ok: shown.ok, error: shown.error });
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
	if (!judge(gate, 'the window labelled "agents" exists after agents_show_window', found, { handles })) return false;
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
	return judge(gate, 'the Agents window shows its view (data-testid=agents-window-view)', view);
}

interface SubLine {
	id: string;
	state: string | null;
	status: string | null;
	team: string | null;
	type: string | null;
	desc: string | null;
	model: string | null;
	elapsed: string | null;
	opacity: number;
	/** The line's own open / folded mark: null when it has none. */
	expanded: string | null;
	/** The whole line's text (to see that what is not read is not shown). */
	text: string;
	/** Right edges (CSS px) and how the model / description fit: the line, the elapsed time, the model, the parent row's <li>, the root card. */
	geo: {
		lineRight: number;
		elapsedRight: number | null;
		elapsedWidth: number | null;
		modelRight: number | null;
		modelScroll: number | null;
		modelClient: number | null;
		descScroll: number | null;
		descClient: number | null;
		descLines: number | null;
		liRight: number | null;
		cardRight: number | null;
	};
	children: SubLine[];
}
interface RowFacts {
	key: string;
	name: string;
	status: string | null;
	selected: boolean;
	/** The open / folded mark: aria-expanded / aria-label / its text; null when the row has none. */
	twisty: { expanded: string | null; label: string | null } | null;
	twistySpace: boolean;
	count: string | null;
	hasList: boolean;
	subs: SubLine[];
}
interface Reading {
	rows: RowFacts[];
	childrenToggles: number;
	innerWidth: number;
}

async function readWindow(): Promise<Reading> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const text = (root: Element, testid: string) => {
			const el = root.querySelector(`[data-testid="${testid}"]`);
			return el ? collapse(el.textContent) : null;
		};
		const lines = (ul: Element | null): SubLine[] =>
			ul
				? Array.from(ul.children)
						.filter((li) => li.classList.contains('subagent-item'))
						.map((li) => {
							const row = li.querySelector(':scope > [data-testid^="subagent-row-"]') as HTMLElement | null;
							const id = row?.getAttribute('data-testid')?.slice('subagent-row-'.length) ?? '';
							const tw = row?.querySelector(`[data-testid="subagent-twisty-${id}"]`) ?? null;
							const el = (t: string) => (row ? (row.querySelector(`[data-testid="${t}-${id}"]`) as HTMLElement | null) : null);
							const right = (x: Element | null) => (x ? x.getBoundingClientRect().right : null);
							const elapsedEl = el('subagent-elapsed');
							const modelEl = el('subagent-model');
							const descEl = el('subagent-desc');
							let descLines: number | null = null;
							if (descEl) {
								const range = document.createRange();
								range.selectNodeContents(descEl);
								descLines = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
							}
							return {
								id,
								state: row?.getAttribute('data-state') ?? null,
								status: row ? text(row, `subagent-status-${id}`) : null,
								team: row ? text(row, `subagent-team-${id}`) : null,
								type: row ? text(row, `subagent-type-${id}`) : null,
								desc: row ? text(row, `subagent-desc-${id}`) : null,
								model: row ? text(row, `subagent-model-${id}`) : null,
								elapsed: row ? text(row, `subagent-elapsed-${id}`) : null,
								opacity: row ? parseFloat(getComputedStyle(row).opacity) : NaN,
								expanded: tw ? tw.getAttribute('aria-expanded') : null,
								text: row ? collapse(row.textContent) : '',
								geo: {
									lineRight: row ? row.getBoundingClientRect().right : NaN,
									elapsedRight: right(elapsedEl),
									elapsedWidth: elapsedEl ? elapsedEl.getBoundingClientRect().width : null,
									modelRight: right(modelEl),
									modelScroll: modelEl ? modelEl.scrollWidth : null,
									modelClient: modelEl ? modelEl.clientWidth : null,
									descScroll: descEl ? descEl.scrollWidth : null,
									descClient: descEl ? descEl.clientWidth : null,
									descLines,
									liRight: right(li.closest('li.agent-row')),
									cardRight: right(li.closest('[data-testid="agents-root"]')),
								},
								children: lines(li.querySelector(`:scope > [data-testid="subagent-children-${id}"]`)),
							};
						})
				: [];
		const rows = Array.from(document.querySelectorAll('li[data-testid^="agent-row-"]')).map((li): RowFacts => {
			const key = li.getAttribute('data-testid')!.slice('agent-row-'.length);
			const tw = li.querySelector(`[data-testid="agent-twisty-${key}"]`);
			const list = li.querySelector(`[data-testid="agent-subagents-${key}"]`);
			return {
				key,
				name: text(li, `agent-name-${key}`) ?? '',
				status: text(li, `agent-status-${key}`),
				selected: li.classList.contains('selected'),
				twisty: tw ? { expanded: tw.getAttribute('aria-expanded'), label: tw.getAttribute('aria-label') } : null,
				twistySpace: li.querySelector(`[data-testid="agent-twisty-space-${key}"]`) !== null,
				count: text(li, `agent-subagent-count-${key}`),
				hasList: list !== null,
				subs: lines(list),
			};
		});
		return { rows, childrenToggles: document.querySelectorAll('[data-testid^="agent-children-toggle"]').length, innerWidth: window.innerWidth };
	}) as Promise<Reading>;
}

const rowNamed = (r: Reading, name: string) => r.rows.find((x) => x.name === name);
function findLine(subs: SubLine[], id: string): SubLine | undefined {
	for (const s of subs) {
		if (s.id === id) return s;
		const c = findLine(s.children, id);
		if (c) return c;
	}
	return undefined;
}
const brief = (subs: SubLine[]): unknown => subs.map((s) => ({ id: s.id, state: s.state, type: s.type, desc: s.desc, model: s.model, team: s.team, elapsed: s.elapsed, opacity: s.opacity, expanded: s.expanded, children: brief(s.children) }));
const rowBrief = (row: RowFacts | undefined) => (row ? { key: row.key, status: row.status, selected: row.selected, twisty: row.twisty, twistySpace: row.twistySpace, count: row.count, hasList: row.hasList, subs: brief(row.subs) } : null);
function allLines(subs: SubLine[]): SubLine[] {
	return subs.flatMap((s) => [s, ...allLines(s.children)]);
}
const EPS = 0.5;

/** AC-122-6 at the default width: every line inside the card, the model whole, the long description cut on one line. */
function judgeLayout(gate: string, r: Reading, e: Expect, when: string): void {
	const p = rowNamed(r, e.parent.name);
	fact(gate, `the window's inner width ${when} (the default, not changed by the gate)`, { innerWidth: r.innerWidth });
	const subs = allLines(p?.subs ?? []);
	if (!judge(gate, `${when}: the lines are there to measure`, subs.length > 0, { lines: subs.length })) return;
	for (const s of subs) {
		const g = s.geo;
		const inside = g.elapsedRight !== null && g.liRight !== null && g.cardRight !== null && (g.elapsedWidth ?? 0) > 0 && g.elapsedRight <= g.liRight + EPS && g.elapsedRight <= g.cardRight + EPS && g.lineRight <= g.liRight + EPS;
		judge(gate, `${when}: ${s.id} (${s.type}): the elapsed time (${s.elapsed}) is drawn and its right edge is inside the parent row's <li> and the card`, inside, { geo: g, elapsed: s.elapsed });
		const modelWhole = g.modelRight !== null && g.modelScroll !== null && g.modelClient !== null && g.modelScroll <= g.modelClient && g.liRight !== null && g.modelRight <= g.liRight + EPS;
		judge(gate, `${when}: ${s.id}: the model name (${s.model}) is whole (scrollWidth <= clientWidth) and inside the <li>`, modelWhole, { geo: g, model: s.model });
		judge(gate, `${when}: ${s.id}: the description is on one line`, g.descLines === 1, { descLines: g.descLines });
	}
	const long = e.subagents.find((x) => x.role === 'long');
	const l = long ? subs.find((s) => s.id === long.id) : undefined;
	judge(gate, `${when}: the long description (${long?.description.length} characters) is cut (scrollWidth > clientWidth)`, l !== undefined && l.geo.descScroll !== null && l.geo.descClient !== null && l.geo.descScroll > l.geo.descClient, { geo: l?.geo ?? null, desc: l?.desc ?? null });
}

const isWorking = (status: string | null | undefined) => (status ?? '').startsWith('● Working');
const isIdle = (status: string | null | undefined) => (status ?? '').startsWith('○ Idle');

async function waitForReading(ok: (r: Reading) => boolean, timeout: number): Promise<{ met: boolean; reading: Reading; ms: number }> {
	const start = Date.now();
	let reading = await readWindow();
	while (!ok(reading)) {
		if (Date.now() - start > timeout) return { met: false, reading, ms: Date.now() - start };
		await browser.pause(500);
		reading = await readWindow();
	}
	return { met: true, reading, ms: Date.now() - start };
}

/** A webdriver click on an element by its data-testid; false (and a fact) when it is not there or the click throws. */
async function clickTestId(testid: string): Promise<boolean> {
	try {
		const el = await browser.$(`[data-testid="${testid}"]`);
		if (!(await el.isExisting())) {
			fact('click', `${testid} is not there`, {});
			return false;
		}
		await el.click();
	} catch (e) {
		fact('click', `the webdriver click on ${testid} threw`, { error: String(e) });
		return false;
	}
	await browser.pause(300);
	return true;
}

// --- the run -------------------------------------------------------------------------------------

describe('要件122 gate (AC-122-10): the subagents of a session under its row in the Agents window', function () {
	this.timeout(420_000);
	let opened = false;
	let listed = false;
	let finished = false;
	let ex: Expect | null = null;
	let parentKey = '';

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		try {
			ex = readExpect();
		} catch (e) {
			judge('setup', 'the req122 fixtures are there (<home>/.req94s2b/req122-expect.json)', false, { home: FX_HOME, error: String(e) });
		}
		fact('setup', 'the app is up with the req94s2b + req122 fixtures (files in the shape Claude Code writes; the real Claude Code is not run)', { variant: VARIANT, expect: ex });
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

	it('G0: the Agents window opens', async () => {
		opened = await openAgentsWindow('G0');
	});

	it('L: the subagent lines under the parent row (type, description, model, team, nesting, order); the parent Working', async () => {
		if (!opened) throw new Error('the Agents window did not open');
		if (!ex) throw new Error('no req122 fixtures');
		const e = ex;
		const [loop, writer, member, long] = e.subagents;
		const ok = (r: Reading) => {
			const p = rowNamed(r, e.parent.name);
			return p !== undefined && e.subagents.every((s) => findLine(p.subs, s.id) !== undefined);
		};
		const { met, reading, ms } = await waitForReading(ok, 45_000);
		const parent = rowNamed(reading, e.parent.name);
		const quiet = rowNamed(reading, e.quiet.name);
		if (!judge('L', `the ${e.subagents.length} subagent lines are under ${e.parent.name}'s row within 45 s`, met, { ms, parent: rowBrief(parent), rows: reading.rows.map((x) => x.name) })) return;
		listed = true;
		parentKey = parent!.key;
		for (const want of e.subagents) {
			const line = findLine(parent!.subs, want.id)!;
			judge('L', `${want.agent_type}: its line shows the type, the description and the short model name`, line.type === want.agent_type && line.desc === want.description && line.model === want.model, { line: brief([line]), want });
			judge('L', `${want.agent_type}: ${want.team === null ? 'no team name' : `the team name "${want.team}"`}`, line.team === want.team, { team: line.team });
			judge('L', `${want.agent_type}: running (data-state=running, not faded)`, line.state === 'running' && line.opacity === 1, { state: line.state, opacity: line.opacity, status: line.status, elapsed: line.elapsed });
		}
		const top = parent!.subs.map((s) => s.id);
		judge('L', 'directly under the session: the loop-item, the team member, the long one (running, the oldest start first); the test-writer is not', JSON.stringify(top) === JSON.stringify([loop.id, member.id, long.id]), { top });
		const m = findLine(parent!.subs, member.id)!;
		judge('L', `the team member in the real shape: its name and its type are the same word (${member.agent_type}), its description and model shown, its customAgentType (${member.custom_agent_type}) not shown`, m.team === member.agent_type && m.type === member.agent_type && m.desc === member.description && m.model === member.model && !m.text.includes(member.custom_agent_type ?? '\u0000'), { line: brief([m]), text: m.text });
		judge('L', 'the team member (no `finished`, spawnDepth 0) is running and directly under the session', m.state === 'running' && top.includes(member.id), { state: m.state });
		judgeLayout('W', reading, e, 'listed');
		const loopLine = findLine(parent!.subs, loop.id)!;
		judge('L', 'the test-writer (parentAgentId = the loop-item) is nested under the loop-item, which has its open mark', loopLine.children.map((c) => c.id).join() === writer.id && loopLine.expanded === 'true', { loop: brief([loopLine]) });
		judge('L', `${e.parent.name} (idle, with running subagents) is Working (契約7)`, isWorking(parent!.status), { status: parent!.status });
		judge('L', `${e.parent.name} has the open mark (aria-expanded true, "Hide subagents") and no count`, parent!.twisty?.expanded === 'true' && parent!.twisty?.label === 'Hide subagents' && parent!.count === null, { twisty: parent!.twisty, count: parent!.count });
		judge('L', `${e.quiet.name} (no subagents) is Idle, has no mark but its space, and no list`, quiet !== undefined && isIdle(quiet.status) && quiet.twisty === null && quiet.twistySpace && !quiet.hasList, { quiet: rowBrief(quiet) });
		judge('L', 'no +N button (agent-children-toggle) in the window', reading.childrenToggles === 0, { childrenToggles: reading.childrenToggles });
		fact('L', 'screenshot: the subagent lines', { file: await shot('req122-listed') });
	});

	it('T: webdriver clicks on the open / folded marks fold and open the lines; the row is not pressed', async () => {
		if (!listed || !ex) throw new Error('the lines were not listed');
		const e = ex;
		const [loop, writer] = e.subagents;
		judge('T', "a webdriver click on the parent row's mark", await clickTestId(`agent-twisty-${parentKey}`), { parentKey });
		let r = await readWindow();
		let p = rowNamed(r, e.parent.name);
		const countText = `· ${e.subagents.length} subagents`;
		judge('T', `folded: no subagent lines, the mark aria-expanded false ("Show subagents"), "${countText}" after the name`, p !== undefined && !p.hasList && p.subs.length === 0 && p.twisty?.expanded === 'false' && p.twisty?.label === 'Show subagents' && p.count === countText, { parent: rowBrief(p) });
		judge('T', 'folded: the parent row is still Working', isWorking(p?.status), { status: p?.status });
		judge('T', 'the click on the mark did not select the row', p?.selected === false, { selected: p?.selected });
		fact('T', 'screenshot: the parent row folded', { file: await shot('req122-folded') });
		await browser.pause(2_500); // a new list: still folded
		r = await readWindow();
		p = rowNamed(r, e.parent.name);
		judge('T', 'still folded after the next list', p !== undefined && !p.hasList && p.count === countText, { parent: rowBrief(p) });

		judge('T', "a webdriver click on the parent row's mark again", await clickTestId(`agent-twisty-${parentKey}`));
		r = await readWindow();
		p = rowNamed(r, e.parent.name);
		judge('T', 'open again: the lines, the mark aria-expanded true, no count', p !== undefined && p.hasList && findLine(p.subs, writer.id) !== undefined && p.twisty?.expanded === 'true' && p.count === null, { parent: rowBrief(p) });

		judge('T', "a webdriver click on the loop-item's mark", await clickTestId(`subagent-twisty-${loop.id}`));
		r = await readWindow();
		p = rowNamed(r, e.parent.name);
		let l = p ? findLine(p.subs, loop.id) : undefined;
		judge('T', "the loop-item folded: the test-writer's line is gone, the loop-item's line stays", l !== undefined && l.expanded === 'false' && l.children.length === 0 && findLine(p!.subs, writer.id) === undefined, { parent: rowBrief(p) });
		judge("T", 'the click on the subagent mark did not select the row', p?.selected === false, { selected: p?.selected });
		judge('T', "a webdriver click on the loop-item's mark again", await clickTestId(`subagent-twisty-${loop.id}`));
		r = await readWindow();
		p = rowNamed(r, e.parent.name);
		l = p ? findLine(p.subs, loop.id) : undefined;
		judge('T', "the loop-item open again: the test-writer's line is back under it", l !== undefined && l.expanded === 'true' && l.children.map((c) => c.id).join() === writer.id, { parent: rowBrief(p) });
	});

	it('F: a meta.json rewritten with "finished": true makes its line finished and faded, after the running ones', async () => {
		if (!listed || !ex) throw new Error('the lines were not listed');
		const e = ex;
		const [loop, writer, member, long] = e.subagents;
		finish(e, loop.id);
		fact('F', 'the loop-item\'s meta.json was rewritten with "finished": true (a new file renamed over it)', { file: metaPath(e, loop.id), mtimeMs: fs.statSync(metaPath(e, loop.id)).mtimeMs });
		const { met, reading, ms } = await waitForReading((r) => findLine(rowNamed(r, e.parent.name)?.subs ?? [], loop.id)?.state === 'finished', CHANGE_TIMEOUT_MS);
		const p = rowNamed(reading, e.parent.name);
		const l = p ? findLine(p.subs, loop.id) : undefined;
		if (!judge('F', 'within 30 s the loop-item\'s line is finished (data-state=finished)', met, { ms, parent: rowBrief(p) })) return;
		finished = true;
		judge('F', 'the finished line is drawn faded (computed opacity < 1)', l !== undefined && l.opacity < 1, { opacity: l?.opacity, status: l?.status, elapsed: l?.elapsed });
		judge('F', 'directly under the session: the running team member and long one first, then the finished loop-item', JSON.stringify(p!.subs.map((s) => s.id)) === JSON.stringify([member.id, long.id, loop.id]), { top: p!.subs.map((s) => s.id) });
		const w = findLine(p!.subs, writer.id);
		judge('F', 'the test-writer is still shown and running', w?.state === 'running', { writer: w ? brief([w]) : null });
		judge('F', 'the parent row is still Working (the test-writer, the team member and the long one run)', isWorking(p!.status), { status: p!.status });
		judgeLayout('W', reading, e, 'with a finished line');
		fact('F', 'screenshot: the loop-item finished', { file: await shot('req122-finished') });
	});

	it('G: a finished line stays within 3 minutes of its meta.json time and is gone after', async () => {
		if (!finished || !ex) throw new Error('the loop-item did not finish');
		const e = ex;
		const [loop, writer, member, long] = e.subagents;
		const m150 = setBack(metaPath(e, loop.id), 150_000);
		fact('G', "the loop-item's meta.json time set 150 s back", { mtimeMs: m150 });
		await browser.pause(6_000);
		let r = await readWindow();
		let p = rowNamed(r, e.parent.name);
		judge('G', '2 min 30 s after it finished, the line is still there (finished)', findLine(p?.subs ?? [], loop.id)?.state === 'finished', { parent: rowBrief(p) });
		const m240 = setBack(metaPath(e, loop.id), 240_000);
		fact('G', "the loop-item's meta.json time set 4 min back", { mtimeMs: m240 });
		const { met, reading, ms } = await waitForReading((x) => {
			const pp = rowNamed(x, e.parent.name);
			return pp !== undefined && findLine(pp.subs, loop.id) === undefined;
		}, CHANGE_TIMEOUT_MS);
		p = rowNamed(reading, e.parent.name);
		judge('G', 'more than 3 min after it finished, the line is gone within 30 s', met, { ms, parent: rowBrief(p) });
		judge('G', 'the team member and the long one are still shown and running', [member, long].every((s) => findLine(p?.subs ?? [], s.id)?.state === 'running'), { parent: rowBrief(p) });
		fact('G', 'where the test-writer (its parent line gone) is now', { writer: (() => { const w = findLine(p?.subs ?? [], writer.id); return w ? brief([w]) : null; })(), top: p?.subs.map((s) => s.id) });
		r = reading;
		judge('G', 'the parent row is still Working', isWorking(rowNamed(r, e.parent.name)?.status), { status: rowNamed(r, e.parent.name)?.status });
	});

	it('S: running ones whose conversation record is 31 min old turn "stalled?"; the parent with none running is Idle', async () => {
		if (!listed || !ex) throw new Error('the lines were not listed');
		const e = ex;
		const [, writer, member, long] = e.subagents;
		const runningOnes = [writer, member, long];
		for (const s of runningOnes) fact('S', `${s.agent_type}'s jsonl time set 31 min back`, { mtimeMs: setBack(jsonlPath(e, s.id), 31 * 60_000) });
		const { met, reading, ms } = await waitForReading((r) => {
			const p = rowNamed(r, e.parent.name);
			return p !== undefined && runningOnes.every((s) => findLine(p.subs, s.id)?.state === 'stalled');
		}, CHANGE_TIMEOUT_MS);
		const p = rowNamed(reading, e.parent.name);
		judge('S', 'within 30 s the test-writer, the team member and the long one are "stalled?" (data-state=stalled)', met, { ms, parent: rowBrief(p) });
		const idle = await waitForReading((r) => isIdle(rowNamed(r, e.parent.name)?.status), CHANGE_TIMEOUT_MS);
		judge('S', 'the parent row (idle, only stalled subagents) is Idle again (契約7: stalled ones are not counted)', idle.met, { ms: idle.ms, status: rowNamed(idle.reading, e.parent.name)?.status });
		fact('S', 'screenshot: stalled', { file: await shot('req122-stalled') });
	});

	it('verdict: every judgement passed', () => {
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`req122 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
