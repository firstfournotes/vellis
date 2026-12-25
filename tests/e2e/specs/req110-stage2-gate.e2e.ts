import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitEvent,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	shot,
	waitForAppMounted,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * 要件110 ステージ2 AC-110-7 と「実機」の基準のリモート分(docs/requirements/req-110.md 契約9; AC-110-2〜6 as the device sees
 * them on a machine): End Session… from the right-click of a remote row — the Agents panel of a window whose root is on an
 * SSH machine (`panel`) and a remote machine's row in the Agents window (`agents-window`) — on a real device, driven against
 * the live webviews of a webdriver build (`scripts/gate-device/run-gate-spec.sh req110s2 panel|agents-window`). The machine
 * is the disposable sshd on 127.0.0.1 (scripts/e2e-sshd.sh, alias `vellis-e2e`); the app runs in that sshd's fake home.
 * The context menu and its items are events / clicks in the page; the End Session… sheet (`plugin:dialog|message`) is
 * answered in the page, so no sheet is left on the screen (the way of req108-stage1-gate's G4). Only with
 * VELLIS_GATE_REALINPUT one real sheet is shown and closed by a real Escape key (G1R).
 *
 * 要件111 ステージ2 で `panel` を書き換えた (docs/requirements/req-111.md 契約1・2・14・19、AC-111-12・15; 区分=仕様の変更に合わせる):
 * the Agents panel and the TMUX panel are one panel `sessions` (src/components/SessionsPanel.svelte; the Sidebar's slot
 * `panel-sessions`). One row per tmux session (`tmux-row-<id>`, its name `.tmux-row-name`), whose End Session… ends the
 * whole session (`tmux_kill_session { session, remote: true }`, the sheet “End tmux Session?”, 要件95 契約9・要件108); a
 * child row (`agents-row-<key>.session-child`, right after its session's row) per agent when a session runs two or more,
 * and one row per agent outside tmux (`agents-row-<key>`, its place `.agents-row-place`) — those two end as 要件110 says
 * (`agents_end_session { key }`). The menu is `.sessions-menu-row[role="menu"]`, its items `[role="menuitem"]`. So in
 * `panel` the fixtures give g110-two / g110-tbg / g110-tbgk a mate agent in another pane (g110-two-mate / g110-tbg-mate /
 * g110-tbgk-mate): their agents are child rows, and G3・G6・G7 judge what they judged before (kill-pane, rm then the pane,
 * a refused rm). g110-one (one agent) is its session's row: G1・G1R・G2 press that row, so its sheet is the tmux one and
 * G2 judges kill-session (the session goes, as before, with no `agents_end_session`). `agents-window` is not changed.
 *
 * Fixtures (scripts/gate-device/req110s2-fixtures.sh; the values in `<base>/expect.json`): the SSH side's throwaway tmux
 * server (socket <base>/rtmux/…) holds
 *   g110-one   one pane; its sh's child `sleep` is the agent of the row g110-one
 *   g110-two   two panes; pane 1's sh's child `sleep` is the agent of the row g110-two
 *   g110-tbg   two panes; pane 1 runs the fake `claude attach bg110tb` (a client that stays)
 *   g110-tbgk  one pane running the fake `claude attach bg110tk`
 * and the remote's first claude is a fake whose `claude agents --json` (over ssh only) lists, under the root
 * <home>/w/proj110: g110-one, g110-two (tmux), g110-bg (Background, id bg110ok), g110-keep (Background, id bg110keep, rm
 * refused), g110-tbg (Background id bg110tb, attached from a pane), g110-tbgk (Background id bg110tk, attached from a pane,
 * rm refused), g110-other (Other: a setsid sleep) and g110-badid (Background, id `bg110.bad`, a shape `claude rm` is never
 * given). Each tmux session is named as its row, so the places leave the session's name out (要件113 契約7). The panel
 * ties g110-tbg / g110-tbgk to their panes (要件109 契約8: tmux · Background); the Agents window does not tie a remote
 * machine's Background (要件109 ステージ2 判断の記録 1) and shows them as Background rows. A row with a pid
 * leaves the list once that pid ended. `claude rm <id>` logs one line, writes the SSH side's panes at that moment
 * (`<probe>/rm-panes-<id>`), refuses bg110keep / bg110tk with one line on standard error, removes the others, and records
 * any flag (`--discard-unpushed`, `--force-remove-worktree`, anything starting with `-`) in `<probe>/forced.log` and fails.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_OUT/req110s2-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact, `environment` = the environment stopped that gate — never green). In both variants, on the
 * rows of the machine:
 *  - S0 the surface (the panel of the ssh root's window / the Agents window's machine vellis-e2e) lists the rows — the
 *       Agents window: the eight rows with their places, g110-one / g110-two `tmux`, g110-bg / g110-keep / g110-tbg /
 *       g110-tbgk `Background`, g110-other `Other` (a session named otherwise than its row would read `tmux · <session>`:
 *       a remote row has no tty); the panel (要件111): the session rows g110-one / g110-two / g110-tbg / g110-tbgk, the child
 *       rows g110-two + g110-two-mate / g110-tbg + g110-tbg-mate / g110-tbgk + g110-tbgk-mate under their sessions, g110-one
 *       with no row of its own, and the rows g110-bg / g110-keep `Background`, g110-other `Other`; the right-click menu of
 *       each row has End Session…, enabled but on Other; a session's row has exactly Open・Open and Detach Others・Copy
 *       Folder Path・Rename Session…(greyed)・End Session… (要件111 契約14)
 *  - G1 (AC-110-2) End Session… on g110-one (the panel: its session's row) answered Cancel, then answered with something
 *       else (null, as a sheet closed otherwise): the sheet is asked once each (the Agents window: “End Agent Session?”;
 *       the panel: “End tmux Session?” and “<name>” and everything running in it will be ended.); nothing ends (no
 *       `agents_end_session`, no `tmux_kill_session`), the pane and the session stay, no `claude rm`; the same with Cancel
 *       on the child row g110-two (the panel) and on g110-bg (no rm)
 *  - G1R (AC-110-2 with real input; only with VELLIS_GATE_REALINPUT and the app already frontmost — nothing is brought to
 *       the front) the real sheet of g110-one shows End Session / Cancel; a real Escape (keycode 53 to the app's pid)
 *       closes it and nothing runs
 *  - G2 g110-one answered End Session — the Agents window (AC-110-3): `agents_end_session` is asked with the row's key
 *       only and answers ended; the panel (要件111 契約14・19, AC-111-12・15): `tmux_kill_session { session: "g110-one",
 *       remote: true }` only, no `agents_end_session`. Both: the session g110-one is gone on the SSH side (its only pane
 *       closed), its agent ended, the row leaves the surface; the other sessions keep their panes; no `claude rm`
 *  - G3 (AC-110-3) g110-two (the panel: its child row): ended; its agent's pane is gone and the session stays with exactly
 *       its other pane (the panel: the mate's, the mate runs on and the session's row stays); the row leaves; no `claude rm`
 *  - G4 (AC-110-4) g110-bg: ended; the fake got `rm bg110ok` once, over ssh, without any flag; the row leaves; no pane
 *       of the SSH side changed
 *  - G5 (AC-110-4 refused) g110-keep: answers the fake's refusal line, the surface shows that one line; `rm bg110keep` once;
 *       the row stays (also after the next reads); no pane changed
 *  - G6 (AC-110-5) g110-tbg: ended; `rm bg110tb` once, over ssh, no flag; the row leaves. The panel (tmux · Background, a child row):
 *       rm ran while the attached pane was still there (rm-panes); then that pane is gone and the session stays with
 *       exactly its other pane. The Agents window (a Background row, AC-110-4 as shown): rm only — no pane of the SSH side
 *       changed, the attached pane and its `claude attach` client stay
 *  - G7 (AC-110-5 / AC-110-4 refused) g110-tbgk (the panel: tmux · Background; the Agents window: Background): answers the
 *       fake's refusal line, shown in the surface; `rm bg110tk` once; the pane, its session and its `claude attach` client
 *       stay (no pane changed); the row stays
 *  - G8 (AC-110-6) g110-other: End Session… is greyed (aria-disabled) with the reason “Running outside tmux in another app's
 *       terminal — it can't be ended here.” as its title; pressing it asks no sheet and runs nothing (no IPC, no rm, the
 *       process lives)
 *  - G9 (AC-110-4 shape) g110-badid: when listed and End Session is answered, nothing runs on the machine (no `rm`)
 *  - G10 (AC-110-7) only the fixed commands reached the fake: no flag was ever passed to `claude rm` (forced.log empty),
 *       every `rm` line is `rm <one of the ids ended above>`, no other command than `agents --json` / `--version` / `rm`.
 *       In the Agents window one more run is expected and left out (2026-12-23, red on the device at 0ce16103): 要件104's
 *       usage bar asks This Mac's claude for the plan limits, `claude -p /cost …` (COST_ARGS of agents/claude_cli.rs) with
 *       side `local`. Only that exact line of This Mac; AC-110-7 is about the machine, and anything else over ssh is red
 *  - the last `it` fails when any judgement failed or any gate was stopped by the environment
 *
 * The user's environment is not touched: every tmux command here runs with `-S <a socket under the base>` (refused
 * otherwise) and without TMUX / TMUX_PANE; the app's tmux uses TMUX_TMPDIR=<base>/ltmux and the shell over the sshd
 * TMUX_TMPDIR=<base>/rtmux (checked by the fixtures over ssh, and the sshd's config again here); ssh only reaches
 * 127.0.0.1's disposable sshd; no real claude runs; the clipboard is never used (Copy Folder Path is not pressed); nothing
 * of the user's is brought to the front (agents_show_window shows the app's own Agents window only); a real key (G1R) is
 * sent only to the app's own pid, only when it is already frontmost. A locked screen or no GUI session stops the run before
 * anything (run-gate-spec.sh, and the lock again here).
 *
 * Build and run (from the repository root; tauri-webdriver on PATH: `cargo install tauri-webdriver`; a GUI session of this
 * user, the screen unlocked):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   out=/private/tmp/vellis-gate110s2 && mkdir -p "$out"
 *   cp src-tauri/target/debug/vellis "$out/vellis-gate110s2"
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o "$out/axtool"
 *   export VELLIS_GATE_BIN="$out/vellis-gate110s2" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_OUT="$out"
 *   # optional (G1R, a real Escape on the real sheet): xcrun swiftc -O scripts/gate-device/realinput.swift -o "$out/realinput"
 *   #   && export VELLIS_GATE_REALINPUT="$out/realinput"   (Accessibility for the terminal; the app must be frontmost)
 *   scripts/gate-device/run-gate-spec.sh req110s2 panel
 *   scripts/gate-device/run-gate-spec.sh req110s2 agents-window
 *   rm -f ~/Library/Preferences/vellis-gate110s2.plist   # the copy's AppKit defaults (lib.sh)
 * Without the app: `scripts/gate-device/req110s2-fixtures.sh fakecheck` (no sshd) and `… selftest` (a throwaway sshd).
 * Runs only under run-gate-spec.sh (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Not run on a device when written
 * (2026-12-20, no GUI session): the red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'panel';
const AGENTS_WINDOW = VARIANT === 'agents-window';
const REPORT = 'req110s2-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ110S2_BASE ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const sshdDir = process.env.VELLIS_E2E_SSHD_DIR ?? '';
const appTmuxTmp = process.env.TMUX_TMPDIR ?? '';
const appRootUri = process.env.VELLIS_E2E_SSH_URI ?? '';

interface PaneRow {
	name: string;
	session: string;
	pane: string;
	pane_pid: number;
}
/** `<base>/expect.json` (req110s2-fixtures.sh). */
interface Expect {
	variant: string;
	base: string;
	home: string;
	alias: string;
	proj: string;
	elsewhere: string;
	ltmux: string;
	rtmux: string;
	lsock: string;
	rsock: string;
	tmux: string;
	remote_tmux: string;
	remote_claude: string;
	remote_path: string;
	node_bin: string;
	probe: string;
	claude_log: string;
	forced_log: string;
	agents_calls: string;
	rows_dir: string;
	sshd_dir: string;
	sshd_port: string;
	config: string;
	settings: string;
	settings_text: string;
	root_uri: string;
	proj_uri: string;
	remote_names: string[];
	rows: {
		one: PaneRow & { pid: number };
		two: PaneRow & { pid: number; other_pane: string };
		bg: { name: string; id: string };
		keep: { name: string; id: string; refuse: string };
		tbg: PaneRow & { id: string; other_pane: string; client: number };
		/** `other_pane`: panel only (the mate's pane, 要件111 ステージ2); null in agents-window. */
		tbgk: PaneRow & { id: string; client: number; refuse: string; other_pane: string | null };
		other: { name: string; pid: number };
		badid: { name: string; id: string };
		/** panel only (要件111 ステージ2): the mate agent in the other pane of g110-two / g110-tbg / g110-tbgk; null in agents-window. */
		mates: { two: MateRow; tbg: MateRow; tbgk: MateRow } | null;
	};
}
interface MateRow {
	name: string;
	session: string;
	pid: number;
	pane: string;
}
let X: Expect;

// The words of the product (expected values, not read from the implementation).
/** $lib/agents/agent-end END_AGENT_SESSION_TITLE. */
const END_TITLE = 'End Agent Session?';
/** $lib/tmux-panel END_SESSION_BUTTON / END_SESSION_CANCEL (the sheet's buttons, AC-769-1). */
const END_BUTTON = 'End Session';
const CANCEL_BUTTON = 'Cancel';
/** The menu item (U+2026). */
const END_ITEM = 'End Session…';
/** 契約6: $lib/agents/agent-end CANNOT_END_OTHER_MESSAGE = Rust's (the dash is U+2014). */
const CANNOT_END_OTHER = "Running outside tmux in another app's terminal — it can't be ended here.";
/** 要件111 契約14・要件95 契約9: $lib/tmux-panel END_SESSION_TITLE / endSessionMessage (a tmux session's row ends the whole session). */
const TMUX_END_TITLE = 'End tmux Session?';
const tmuxEndBody = (session: string) => `“${session}” and everything running in it will be ended.`;
/** 要件111 契約14: the items of a tmux session's row (Rename Session… greyed in an ssh root's window, 要件108 (d)). */
const TMUX_ROW_MENU = ['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…'];
const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';
/** 要件111 契約1: the one panel of the sessions (it was `agents` and `tmux`). */
const SESSIONS_PANEL_ID = 'sessions';
const PANEL_SECTION = '[data-testid="panel-sessions"]';
const PANEL = `${PANEL_SECTION} .sessions-panel`;
const MAIN = 'main';
const AGENTS = 'agents';
/** The keycode of Escape (realinput key). */
const KEY_ESCAPE = 53;
const CAPTURE = ['agents_end_session', 'agent_panel_list', 'tmux_kill_session', 'tmux_list'];
/** How long a row may take to leave the surface after it ended (the page reads again at once; the next reads follow). */
const LEAVE_MS = 30_000;

/**
 * A tmux row's place. 要件113 契約7: the session's name is left out when it is the row's name (`tmux`). Otherwise the panel
 * writes `tmux: <session>` ($lib/agents/agent-panel agentPanelPlace) and the Agents window `tmux · <session>`
 * ($lib/agents/snapshot rowPlaceText; a remote row has no tty).
 */
const tmuxPlace = (session: string, rowName: string) => (session === rowName ? 'tmux' : AGENTS_WINDOW ? `tmux · ${session}` : `tmux: ${session}`);
/** The panel's tmux · Background row (要件109 契約1・8 + 要件113 契約7: the session's name is left out when it is the row's name). */
const tmuxBackgroundPlace = (session: string, rowName: string) => (session === rowName ? 'tmux · Background' : `tmux: ${session} · Background`);
/**
 * The place of g110-tbg / g110-tbgk: the panel ties a Background attached from a pane to that pane (要件109 契約8,
 * `tie_background_clients`); the Agents window does not tie a remote machine's Background (要件109 ステージ2 判断の記録 1)
 * and shows it as a Background row.
 */
const attachedBackgroundPlace = (session: string, rowName: string) => (AGENTS_WINDOW ? 'Background' : tmuxBackgroundPlace(session, rowName));
/** How S0 shows g110-tbg / g110-tbgk in this variant (for the messages). */
const ATTACHED_KIND = AGENTS_WINDOW ? 'Background' : 'tmux · Background (a child row)';

/**
 * 要件111 契約2: a row of the surface — a tmux session's row (`tmux`), a child row (`child`: an agent of a session that runs
 * two or more) or an agent's row of its own (`agent`: outside tmux; every row of the Agents window).
 */
type RowType = 'tmux' | 'child' | 'agent';
/** g110-one: the panel → its session's row (the session runs one agent); the Agents window → an agent's row. */
const ONE_TYPE: RowType = AGENTS_WINDOW ? 'agent' : 'tmux';
/** g110-two / g110-tbg / g110-tbgk: the panel → child rows (each session also runs its mate); the Agents window → agents' rows. */
const CHILD_TYPE: RowType = AGENTS_WINDOW ? 'agent' : 'child';

const pause = (ms: number) => browser.pause(ms);
const sorted = (xs: string[]) => [...xs].sort();
const same = (a: string[], b: string[]) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, variant: VARIANT, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, variant: VARIANT, item, ...extra });
}
/** The environment, not the product, stopped `gate`: one `environment` row (no `pass`); never green. */
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): void {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...extra });
}
/** A product judgement the rest of the `it` depends on: judged, and the `it` ends when it failed. */
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}

async function waitFor<T>(read: () => Promise<T> | T, ok: (v: T) => boolean, timeout: number, step = 250): Promise<{ value: T; ok: boolean }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!ok(value) && Date.now() < deadline) {
		await pause(step);
		value = await read();
	}
	return { value, ok: ok(value) };
}

// --- the SSH side's throwaway tmux server ------------------------------------------------------------

/** The gate's tmux on the SSH side: always `-S <the throwaway socket under the base>`, never TMUX, never the user's server. */
function tmux(args: string[]): string {
	if (!base || !X.rsock.startsWith(`${base}/`) || !X.rtmux.startsWith(`${base}/`)) {
		throw new Error(`refusing tmux: the socket ${X.rsock} is not under the gate's base ${base}`);
	}
	return execFileSync(X.tmux, ['-S', X.rsock, ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: { HOME: X.home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', TMUX_TMPDIR: X.rtmux },
	});
}
function sessionNames(): string[] {
	try {
		return tmux(['list-sessions', '-F', '#{session_name}']).split('\n').filter(Boolean);
	} catch {
		return [];
	}
}
/** Every pane of the SSH side as `<session> <pane id>` (sorted); [] when the server is gone or cannot be read. */
function allPanes(): string[] {
	try {
		return sorted(tmux(['list-panes', '-a', '-F', '#{session_name} #{pane_id}']).split('\n').filter(Boolean));
	} catch {
		return [];
	}
}
/** The pane ids of `session` (null: no such session). */
function panesOf(session: string): string[] | null {
	if (!sessionNames().includes(session)) return null;
	try {
		return tmux(['list-panes', '-s', '-t', `=${session}`, '-F', '#{pane_id}']).split('\n').filter(Boolean);
	} catch {
		return null;
	}
}
const paneExists = (pane: string) => allPanes().some((l) => l.endsWith(` ${pane}`));
function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code === 'EPERM';
	}
}

// --- the logs and the list of the fake claude ------------------------------------------------------------

function linesOf(file: string): string[] {
	try {
		return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
	} catch {
		return [];
	}
}
interface ClaudeRun {
	t: number;
	side: string;
	pwd: string;
	args: string;
}
/** The fake's runs other than `agents --json` / `--version` (time \t ssh|local \t PWD \t arguments). */
const claudeLog = (): ClaudeRun[] =>
	linesOf(X.claude_log).map((l) => {
		const [t, side, pwd, ...rest] = l.split('\t');
		return { t: Number(t), side: side ?? '', pwd: pwd ?? '', args: rest.join('\t') };
	});
const rmRuns = () => claudeLog().filter((r) => r.args === 'rm' || r.args.startsWith('rm '));
const rmOf = (id: string) => claudeLog().filter((r) => r.args === `rm ${id}`);
/** 要件104's usage bar of the Agents window on This Mac (COST_ARGS of agents/claude_cli.rs): not of End Session…, G10. */
const isUsageBarRun = (r: ClaudeRun) =>
	AGENTS_WINDOW && r.side === 'local' && r.args === '-p /cost --no-session-persistence --output-format json';
const forced = () => linesOf(X.forced_log);
/** Whether the fake still lists the background session `id` (its row file is there). */
function listed(id: string): boolean {
	try {
		return fs.readdirSync(X.rows_dir).some((f) => f.endsWith('.json') && fs.readFileSync(path.join(X.rows_dir, f), 'utf8').includes(`"id":"${id}"`));
	} catch {
		return false;
	}
}
/** The SSH side's panes when the fake ran `rm <id>` (null: it did not run). */
function rmPanes(id: string): string[] | null {
	const f = path.join(X.probe, `rm-panes-${id}`);
	return fs.existsSync(f) ? linesOf(f) : null;
}

// --- the app, the screen ---------------------------------------------------------------------------

function ax(args: string[]): Record<string, unknown>[] | null {
	if (!axtool || !bin) return null;
	try {
		return execFileSync(axtool, args, { encoding: 'utf8', env: { ...process.env, AXTOOL_EXPECT_EXE: bin }, timeout: 30_000 })
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((l) => JSON.parse(l) as Record<string, unknown>);
	} catch {
		return null;
	}
}
/** realinput (only with VELLIS_GATE_REALINPUT): one JSON object per line; null when it refused. */
function ri(args: string[]): Record<string, unknown>[] | null {
	if (!realinput || !bin) return null;
	try {
		return execFileSync(realinput, args, { encoding: 'utf8', env: { ...process.env, REALINPUT_EXPECT_EXE: bin }, timeout: 30_000 })
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((l) => JSON.parse(l) as Record<string, unknown>);
	} catch {
		return null;
	}
}
/** The app (not a relay the app started: `<bin> --agents-tmux-relay`). */
function appPid(): number | null {
	const pids = (ax(['pids-of-exe', bin]) ?? []).map((r) => Number(r.pid)).filter((p) => Number.isInteger(p) && p > 0);
	const apps = pids.filter((p) => {
		try {
			return !execFileSync('ps', ['-p', String(p), '-o', 'args='], { encoding: 'utf8', timeout: 10_000 }).includes('--agents-tmux-relay');
		} catch {
			return false;
		}
	});
	return apps.length === 1 ? apps[0]! : null;
}
function screenLocked(): boolean {
	try {
		const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
		return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
	} catch {
		return false;
	}
}
let pid: number | null = null;

// --- the windows -----------------------------------------------------------------------------------

let current = MAIN;
async function switchTo(label: string): Promise<void> {
	await browser.switchToWindow(label);
	current = label;
}
async function inWindow<T>(label: string, run: () => Promise<T>): Promise<T> {
	const prev = current;
	if (prev !== label) await switchTo(label);
	try {
		return await run();
	} finally {
		if (prev !== label) await switchTo(prev).catch(() => {});
	}
}

// --- the sheet: answered in the page -------------------------------------------------------------------

/**
 * `plugin:dialog|message` is answered in the page from a queue (`answers`; empty → Cancel, so nothing ends by mistake) and
 * recorded. With `pass` the next ones reach the real sheet (G1R). Installed after the recorder (it wraps its fetch).
 */
interface DialogStub {
	asked: { body: string; answer: string | null; real: boolean }[];
	answers: (string | null)[];
	pass: boolean;
}
async function installDialogStub(): Promise<void> {
	await browser.execute((cancel) => {
		const w = window as unknown as { __req110s2?: DialogStub };
		if (w.__req110s2) return;
		const stub: DialogStub = { asked: [], answers: [], pass: false };
		w.__req110s2 = stub;
		const inner = window.fetch;
		window.fetch = function (this: typeof window, input: RequestInfo | URL, init?: RequestInit) {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
			if (decodeURIComponent(url).startsWith('ipc://localhost/plugin:dialog|message')) {
				const body = typeof init?.body === 'string' ? init.body : '?';
				if (stub.pass) {
					stub.asked.push({ body, answer: null, real: true });
					return inner.call(this, input, init);
				}
				const answer = stub.answers.length > 0 ? stub.answers.shift()! : cancel;
				stub.asked.push({ body, answer, real: false });
				return Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } }));
			}
			return inner.call(this, input, init);
		} as typeof window.fetch;
	}, CANCEL_BUTTON);
}
async function queueAnswers(answers: (string | null)[]): Promise<void> {
	await browser.execute((list) => {
		const s = (window as unknown as { __req110s2?: DialogStub }).__req110s2;
		if (!s) throw new Error('the dialog stub is not installed');
		s.answers = list;
	}, answers);
}
async function setPass(on: boolean): Promise<void> {
	await browser.execute((v) => {
		const s = (window as unknown as { __req110s2?: DialogStub }).__req110s2;
		if (s) s.pass = v;
	}, on);
}
async function dialogsAsked(): Promise<DialogStub['asked']> {
	return browser.execute(() => (window as unknown as { __req110s2?: DialogStub }).__req110s2?.asked ?? []);
}

// --- the surface: the panel of the ssh root's window, or the Agents window's machine ---------------------------

interface RowView {
	key: string;
	/** A tmux session's row: the session's name; any other row: the agent's name. */
	name: string;
	/** An agent's row of its own: its place; a tmux session's row and a child row: '' (none is shown). */
	place: string;
	type: RowType;
	/** A child row: the name of the session's row it is under; otherwise null. */
	parent: string | null;
}
interface MenuItem {
	text: string;
	greyed: boolean;
	reason: string | null;
}
/** The window the rows are in (main for the panel, agents for the Agents window). */
const surfaceWindow = () => (AGENTS_WINDOW ? AGENTS : MAIN);

async function readRows(): Promise<RowView[]> {
	return inWindow(surfaceWindow(), () =>
		browser.execute(
			(agentsWindow, alias, panelSel) => {
				const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
				if (!agentsWindow) {
					// 要件111 契約2: the Sessions panel's rows in their order; a child row comes right after its session's row.
					let session: string | null = null;
					const sel = `${panelSel} .sessions-list .session-row[data-testid^="tmux-row-"], ${panelSel} .sessions-list .session-row[data-testid^="agents-row-"]`;
					return Array.from(document.querySelectorAll<HTMLElement>(sel)).map((b) => {
						const testid = b.getAttribute('data-testid') ?? '';
						const tmux = testid.startsWith('tmux-row-');
						const type: 'tmux' | 'child' | 'agent' = tmux ? 'tmux' : b.classList.contains('session-child') ? 'child' : 'agent';
						const name = collapse(b.querySelector(tmux ? '.tmux-row-name' : '.agents-row-name')?.textContent);
						if (tmux) session = name;
						else if (type === 'agent') session = null;
						return {
							key: testid.replace(/^(tmux|agents)-row-/, ''),
							name,
							place: type === 'agent' ? collapse(b.querySelector('.agents-row-place')?.textContent) : '',
							type,
							parent: type === 'child' ? session : null,
						};
					});
				}
				return Array.from(document.querySelectorAll<HTMLElement>('li[data-testid^="agent-row-"]'))
					.filter((li) => {
						const m = li.closest<HTMLElement>('[data-testid="agents-machine"]');
						return m?.dataset.remote === 'true' && m.dataset.machine === alias;
					})
					.map((li) => ({
						key: (li.getAttribute('data-testid') ?? '').replace(/^agent-row-/, ''),
						name: collapse(li.querySelector('.agent-name')?.textContent),
						place: collapse(li.querySelector('.agent-place')?.textContent),
						type: 'agent' as const,
						parent: null,
					}));
			},
			AGENTS_WINDOW,
			X.alias,
			PANEL,
		),
	);
}
/**
 * The row `name` of the type `type` (要件111: in the panel a session's row and the child row of its agent can share a name,
 * g110-two). Without `type`: any row of that name.
 */
const rowNamed = (rows: RowView[], name: string, type?: RowType) => rows.find((r) => r.name === name && (type === undefined || r.type === type)) ?? null;
const describeRows = (rows: RowView[]) => rows.map((x) => `${x.type}:${x.name}${x.place ? ` (${x.place})` : ''}${x.parent ? ` under ${x.parent}` : ''}`);

/** Open the right-click menu of the row `name` of the type `type` (a `contextmenu` event at the row). */
async function openMenu(name: string, type: RowType): Promise<boolean> {
	return inWindow(surfaceWindow(), () =>
		browser.execute(
			(agentsWindow, alias, n, t, panelSel) => {
				const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
				let candidates: HTMLElement[];
				if (agentsWindow) {
					candidates =
						t !== 'agent'
							? []
							: Array.from(document.querySelectorAll<HTMLElement>('li[data-testid^="agent-row-"]')).filter((li) => {
									const m = li.closest<HTMLElement>('[data-testid="agents-machine"]');
									return m?.dataset.remote === 'true' && m.dataset.machine === alias && collapse(li.querySelector('.agent-name')?.textContent) === n;
								});
				} else {
					const sel = t === 'tmux' ? 'button.session-row[data-testid^="tmux-row-"]' : 'button.session-row[data-testid^="agents-row-"]';
					candidates = Array.from(document.querySelectorAll<HTMLElement>(`${panelSel} .sessions-list ${sel}`)).filter((b) => {
						if (t === 'child' && !b.classList.contains('session-child')) return false;
						if (t === 'agent' && b.classList.contains('session-child')) return false;
						return collapse(b.querySelector(t === 'tmux' ? '.tmux-row-name' : '.agents-row-name')?.textContent) === n;
					});
				}
				const row = candidates[0];
				if (!row || candidates.length !== 1) return false;
				const box = row.getBoundingClientRect();
				row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 12, clientY: box.top + 8, button: 2 }));
				return true;
			},
			AGENTS_WINDOW,
			X.alias,
			name,
			type,
			PANEL,
		),
	);
}
/** 要件111: the Sessions panel's row menu (`.sessions-menu-row[role="menu"]`, its `[role="menuitem"]` buttons). */
const MENU_ITEMS_SELECTOR = () => (AGENTS_WINDOW ? '[data-testid="agents-row-menu"] .agents-row-menu-item' : `${PANEL} .sessions-menu-row[role="menu"] [role="menuitem"]`);
async function readMenu(): Promise<MenuItem[] | null> {
	return inWindow(surfaceWindow(), () =>
		browser.execute((sel) => {
			const items = Array.from(document.querySelectorAll<HTMLButtonElement>(sel));
			if (items.length === 0) return null;
			return items.map((b) => ({
				text: (b.textContent ?? '').trim(),
				greyed: b.disabled || b.getAttribute('aria-disabled') === 'true',
				reason: b.getAttribute('title'),
			}));
		}, MENU_ITEMS_SELECTOR()),
	);
}
async function clickMenuItem(label: string): Promise<boolean> {
	return inWindow(surfaceWindow(), () =>
		browser.execute(
			(sel, l) => {
				const item = Array.from(document.querySelectorAll<HTMLElement>(sel)).find((b) => (b.textContent ?? '').trim() === l);
				if (!item) return false;
				item.click();
				return true;
			},
			MENU_ITEMS_SELECTOR(),
			label,
		),
	);
}
/** Close an open menu (Escape on the window, as the components listen for it). */
async function closeMenu(): Promise<void> {
	await inWindow(surfaceWindow(), () =>
		browser.execute(() => {
			window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		}),
	);
}
/** The one line the surface shows (the panel's click notice, the Agents window's end notice). */
async function readNotice(): Promise<string | null> {
	return inWindow(surfaceWindow(), () =>
		browser.execute((sel) => {
			const el = document.querySelector(sel);
			return el ? (el.textContent ?? '').replace(/\s+/g, ' ').trim() : null;
		}, AGENTS_WINDOW ? '[data-testid="agents-end-notice"]' : `${PANEL} [data-testid="agents-click-notice"]`),
	);
}

// --- the IPC of the surface's page -------------------------------------------------------------------

const argsOf = (c: CapturedIpc | null | undefined): Record<string, unknown> => (c?.args && typeof c.args === 'object' ? (c.args as Record<string, unknown>) : {});
const bodyOf = (c: CapturedIpc | null | undefined): Record<string, unknown> => (c?.body && typeof c.body === 'object' ? (c.body as Record<string, unknown>) : {});
const isAnswered = (c: CapturedIpc) => c.done === true;
async function ipcMark(): Promise<number> {
	return inWindow(surfaceWindow(), async () => (await readCapturedIpc()).length);
}
async function ipcAfter(mark: number, cmd?: string): Promise<CapturedIpc[]> {
	return inWindow(surfaceWindow(), async () => (await readCapturedIpc()).slice(mark).filter((c) => cmd === undefined || c.cmd === cmd));
}
const brief = (list: CapturedIpc[]) => list.filter((c) => c.cmd !== 'agent_panel_list' && c.cmd !== 'tmux_list').map((c) => ({ seq: c.seq, cmd: c.cmd, args: c.args, ok: c.ok, body: c.body }));
/** The commands that end something (an agent's row: agents_end_session; a tmux session's row: tmux_kill_session). */
const ENDS = ['agents_end_session', 'tmux_kill_session'];
async function endsAfter(mark: number): Promise<CapturedIpc[]> {
	return (await ipcAfter(mark)).filter((c) => ENDS.includes(c.cmd));
}

async function prepareThePage(): Promise<void> {
	await waitForAppMounted();
	await installGateRecorder();
	await assertIpcInterceptionWorks();
	await setIpcCapture(CAPTURE);
	await installDialogStub();
}

// --- one End Session… --------------------------------------------------------------------------------

interface Ended {
	/** The row's type (要件111: a tmux session's row ends with tmux_kill_session, any other with agents_end_session). */
	type: RowType;
	/** The command its End Session… sends. */
	cmd: 'agents_end_session' | 'tmux_kill_session';
	/** The answer of `cmd` (null: not asked, or not answered in time). */
	answer: CapturedIpc | null;
	/** Every `cmd` after the press. */
	calls: CapturedIpc[];
	/** Every other ending command after the press (the one `cmd` is not: none is expected). */
	other: CapturedIpc[];
	/** The sheets asked after the press. */
	dialogs: DialogStub['asked'];
	/** The first line the surface showed after the press (null: none). */
	notice: string | null;
	/** The row's key as the surface had it. */
	key: string | null;
}

/** 要件111 契約14: the command End Session… of a row of `type` sends. */
const endCommandOf = (type: RowType): Ended['cmd'] => (type === 'tmux' ? 'tmux_kill_session' : 'agents_end_session');

/**
 * Right-click the row `name` of the type `type`, check its End Session… is there and enabled, answer the sheet with
 * `answers` (in the page), press End Session… and wait for its command (`expectCall`) and the one line the surface may show.
 */
async function endRow(gate: string, name: string, type: RowType, answers: (string | null)[], expectCall: boolean): Promise<Ended> {
	const cmd = endCommandOf(type);
	const row = rowNamed(await readRows(), name, type);
	must(gate, `the surface lists ${name} (${type} row)`, row !== null);
	const asked = (await inWindow(surfaceWindow(), dialogsAsked)).length;
	await inWindow(surfaceWindow(), () => queueAnswers(answers));
	const mark = await ipcMark();
	must(gate, `the ${type} row of ${name} gets the context menu (a contextmenu event)`, await openMenu(name, type));
	const menu = await waitFor(readMenu, (m) => m !== null && m.some((i) => i.text === END_ITEM), 10_000, 150);
	const item = menu.value?.find((i) => i.text === END_ITEM) ?? null;
	must(gate, `its menu has “${END_ITEM}”, enabled`, !!item && !item.greyed, { menu: menu.value });
	must(gate, `“${END_ITEM}” is pressed`, await clickMenuItem(END_ITEM));
	// The one line lives 4 s: read it while waiting for the answer.
	let notice: string | null = null;
	const done = await waitFor(
		async () => {
			notice = notice ?? (await readNotice());
			return ipcAfter(mark, cmd);
		},
		(l) => (expectCall ? l.some(isAnswered) : false),
		expectCall ? 150_000 : 3_000,
		100,
	);
	if (expectCall && notice === null) notice = (await waitFor(readNotice, (n) => n !== null, 1_500, 100)).value;
	const dialogs = (await inWindow(surfaceWindow(), dialogsAsked)).slice(asked);
	const answer = done.value.find(isAnswered) ?? null;
	const other = (await endsAfter(mark)).filter((c) => c.cmd !== cmd);
	fact(gate, `End Session… on ${name} (${type} row)`, { answers, dialogs, ipc: brief(await ipcAfter(mark)), notice });
	return { type, cmd, answer, calls: done.value, other, dialogs, notice, key: row!.key };
}
/**
 * The sheet was asked once, with the title and the row's name, and answered `answer` in the page. A tmux session's row
 * (要件111 契約14・要件95 契約9): “End tmux Session?” and `“<name>” and everything running in it will be ended.`; any other
 * row: “End Agent Session?” (要件110 契約2).
 */
function judgeSheet(gate: string, e: Ended, name: string, answer: string | null): void {
	const d = e.dialogs;
	const title = e.type === 'tmux' ? TMUX_END_TITLE : END_TITLE;
	const words = e.type === 'tmux' ? tmuxEndBody(name) : name;
	judge(gate, `the sheet “${title}” is asked once, naming ${name}, answered ${JSON.stringify(answer)} in the page`, d.length === 1 && !d[0]!.real && d[0]!.answer === answer && d[0]!.body.includes(title) && d[0]!.body.includes(words), { dialogs: d, words });
}
/** `agents_end_session` was asked once with the row's key only and answered `{ action }` (and `text` for a notice); nothing else ended. */
function judgeAnswer(gate: string, e: Ended, action: 'ended' | 'notice' | 'nothing', text?: string): void {
	const a = e.answer;
	const args = argsOf(a);
	judge(gate, 'agents_end_session is asked once, with the row’s key only (契約3: the page sends the key)', e.cmd === 'agents_end_session' && e.calls.length === 1 && JSON.stringify(Object.keys(args)) === JSON.stringify(['key']) && args.key === e.key, { args, key: e.key, calls: brief(e.calls) });
	judge(gate, `agents_end_session answers ${action}${text ? ` “${text}”` : ''}`, !!a && a.ok && bodyOf(a).action === action && (text === undefined || bodyOf(a).text === text), { answer: a && a.body });
	judge(gate, 'no tmux_kill_session (an agent’s row never ends its whole session: 要件111 契約14)', e.other.length === 0, { other: brief(e.other) });
}
/**
 * 要件111 契約14・17・19 (a tmux session's row of an ssh root's window): `tmux_kill_session` was asked once with the session's
 * name and `remote: true` only (Rust finds the machine from the window), answered without an error; no agents_end_session.
 */
function judgeKill(gate: string, e: Ended, session: string): void {
	const a = e.answer;
	const args = argsOf(a);
	judge(gate, `tmux_kill_session is asked once, with { session: "${session}", remote: true } only`, e.cmd === 'tmux_kill_session' && e.calls.length === 1 && JSON.stringify(Object.keys(args).sort()) === JSON.stringify(['remote', 'session']) && args.session === session && args.remote === true, { args, calls: brief(e.calls) });
	judge(gate, 'tmux_kill_session answers without an error', !!a && a.ok, { answer: a && a.body });
	judge(gate, 'no agents_end_session (the session’s row ends the whole session: 要件111 契約14)', e.other.length === 0, { other: brief(e.other) });
}
/** The row `name` of `type` leaves the surface within LEAVE_MS. */
async function judgeLeaves(gate: string, name: string, type: RowType): Promise<void> {
	const started = Date.now();
	const r = await waitFor(readRows, (rows) => rowNamed(rows, name, type) === null, LEAVE_MS, 300);
	judge(gate, `the ${type} row ${name} leaves the surface`, r.ok, { after_ms: Date.now() - started, rows: describeRows(r.value) });
}
/** The row `name` of `type` stays in the surface (also after the next reads: 7 s). */
async function judgeStays(gate: string, name: string, type: RowType): Promise<void> {
	await pause(7_000);
	const rows = await readRows();
	judge(gate, `the ${type} row ${name} stays in the surface (after the next reads)`, rowNamed(rows, name, type) !== null, { rows: describeRows(rows) });
}
/** The SSH side's panes are exactly `before` without `gone`. */
function panesAfter(before: string[], gone: string[]): string[] {
	return before.filter((l) => !gone.some((p) => l.endsWith(` ${p}`)));
}

// =======================================================================================
describe('要件110 ステージ2 AC-110-7 gate: End Session… on the rows of a machine (the panel of an ssh root’s window, the Agents window’s remote machine)', function () {
	this.timeout(1_800_000);
	let usable = false;
	const ready: Record<string, boolean> = {};
	const ended: string[] = [];

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_REQ110S2_BASE: base, VELLIS_E2E_SSH_HOME: sshHome, VELLIS_E2E_SSHD_DIR: sshdDir, TMUX_TMPDIR: appTmuxTmp, VELLIS_E2E_SSH_URI: appRootUri })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req110s2)`);
		}
		X = JSON.parse(fs.readFileSync(path.join(base, 'expect.json'), 'utf8')) as Expect;
		const refuse = (reason: string, extra: Record<string, unknown> = {}) => {
			environment('setup', reason, extra);
			throw new Error(`environment (setup): ${reason}`);
		};
		if (X.variant !== VARIANT) refuse(`the fixtures were made for ${X.variant}, not ${VARIANT}`);
		if (process.env.TMUX || process.env.TMUX_PANE) refuse('TMUX / TMUX_PANE are set in the runner; refusing (run-gate-spec.sh drops them)');
		if (appTmuxTmp !== X.ltmux) refuse(`the app's TMUX_TMPDIR (${appTmuxTmp}) is not the gate's This Mac folder ${X.ltmux}; refusing to touch tmux`);
		if (!X.rtmux.startsWith(`${base}/`) || !X.ltmux.startsWith(`${base}/`)) refuse('the tmux folders are not under the base; refusing');
		if (X.home !== fs.realpathSync(sshHome)) refuse(`the fixtures' home ${X.home} is not the sshd's fake home ${sshHome}`);
		if (fs.realpathSync(sshdDir) !== X.sshd_dir) refuse(`the fixtures' sshd ${X.sshd_dir} is not this run's ${sshdDir}`);
		if (appRootUri !== X.root_uri) refuse(`the app's root ${appRootUri} is not the fixtures' ${X.root_uri}`);
		const sshdConfig = fs.readFileSync(path.join(sshdDir, 'sshd', 'sshd_config'), 'utf8');
		const setEnv = sshdConfig.split('\n').find((l) => l.startsWith('SetEnv ')) ?? '';
		if (!setEnv.split(/\s+/).includes(`TMUX_TMPDIR=${X.rtmux}`)) refuse('the sshd does not set TMUX_TMPDIR to the gate’s SSH folder; refusing', { setEnv });
		if (!sshdConfig.split('\n').includes('ListenAddress 127.0.0.1')) refuse('the sshd does not listen on 127.0.0.1 only; refusing');
		const settings = fs.readFileSync(X.settings, 'utf8');
		if (AGENTS_WINDOW !== settings.includes('agents.remoteHosts')) refuse(`settings.json ${AGENTS_WINDOW ? 'does not register' : 'registers'} the machine; ${VARIANT} needs ${AGENTS_WINDOW ? 'it registered' : 'none'}`, { settings });
		if (X.remote_claude !== `${X.home}/.local/bin/claude`) refuse(`the remote's first claude is ${X.remote_claude}, not the fake`);
		if (!same(sessionNames(), [X.rows.one.session, X.rows.two.session, X.rows.tbg.session, X.rows.tbgk.session])) refuse('the SSH side’s throwaway server does not hold the four sessions', { sessions: sessionNames() });
		// 要件111 ステージ2: the panel's fixtures give g110-two / g110-tbg / g110-tbgk their mates (child rows); the Agents window's do not.
		if (AGENTS_WINDOW !== (X.rows.mates === null)) refuse(`the fixtures ${X.rows.mates === null ? 'have no' : 'have'} mates; ${VARIANT} needs ${AGENTS_WINDOW ? 'none' : 'them'}`, { mates: X.rows.mates });
		if (X.rows.mates) {
			const m = X.rows.mates;
			if (m.two.pane !== X.rows.two.other_pane || m.tbg.pane !== X.rows.tbg.other_pane || m.tbgk.pane !== X.rows.tbgk.other_pane) refuse('the mates are not in the other pane of their sessions', { mates: m, rows: X.rows });
			if (![m.two.pid, m.tbg.pid, m.tbgk.pid].every(alive)) refuse('a mate agent is not running', { mates: m });
		}
		await prepareThePage();
		pid = appPid();
		const lock = await waitFor(() => screenLocked(), (l) => !l, 120_000, 5_000);
		usable = !lock.value;
		if (lock.value) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked) for 2 minutes; nothing was run');
		fact('setup', 'the app is up with the fixtures', { pid, expect: X, setEnv, settings, panes: allPanes(), realinput: realinput !== '' });
	});

	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
		await closeMenu().catch(() => {});
		await switchTo(MAIN).catch(() => {});
	});

	after(async function () {
		if (!DEVICE) return;
		const dialogs = await inWindow(surfaceWindow(), dialogsAsked).catch(() => null);
		await inWindow(surfaceWindow(), restoreGateRecorder).catch(() => undefined);
		if (AGENTS_WINDOW) await restoreGateRecorder().catch(() => undefined);
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails, environments, dialogs, claude_log: X ? claudeLog() : null, forced: X ? forced() : null, panes: X ? allPanes() : null });
	});

	it('S0: the surface lists the machine’s rows (the panel: session rows, child rows, rows outside tmux); End Session… is enabled on the tmux / Background rows', async function () {
		if (!usable) return this.skip();
		if (AGENTS_WINDOW) {
			const shown = await invokeFromPage<null>('agents_show_window');
			fact('S0', 'agents_show_window from the document window (the command Window ▸ Agents runs)', { ok: shown.ok, error: shown.error });
			const found = await waitFor(async () => (await browser.getWindowHandles()).includes(AGENTS), (v) => v, 15_000, 300);
			must('S0', 'the window labelled "agents" exists after agents_show_window', found.ok);
			await inWindow(AGENTS, async () => {
				const view = await waitFor(() => browser.execute(() => document.querySelector('[data-testid="agents-window-view"]') !== null), (v) => v, 20_000, 300);
				must('S0', 'the Agents window shows its view', view.ok);
				await prepareThePage();
			});
		} else {
			// 要件111 契約1: the Sessions panel (View ▸ Panels ▸ Sessions's event when it is not shown).
			const present = () => inWindow(MAIN, () => browser.execute((sel) => document.querySelector(sel) !== null, PANEL));
			let shown = await present();
			if (!shown) {
				await emitEvent(MENU_TOGGLE_PANEL_EVENT, SESSIONS_PANEL_ID);
				shown = (await waitFor(present, (v) => v, 10_000)).value;
			}
			must('S0', 'the Sessions panel is shown in the ssh root’s window', shown);
		}
		const r = X.rows;
		/** What S0 expects of each row: its type, and its place (an agent's row) or its session (a child row). */
		type Want = { name: string; type: RowType; place?: string; parent?: string };
		let want: Want[];
		if (AGENTS_WINDOW || !r.mates) {
			want = [
				{ name: r.one.name, type: 'agent', place: tmuxPlace(r.one.session, r.one.name) },
				{ name: r.two.name, type: 'agent', place: tmuxPlace(r.two.session, r.two.name) },
				{ name: r.bg.name, type: 'agent', place: 'Background' },
				{ name: r.keep.name, type: 'agent', place: 'Background' },
				{ name: r.tbg.name, type: 'agent', place: attachedBackgroundPlace(r.tbg.session, r.tbg.name) },
				{ name: r.tbgk.name, type: 'agent', place: attachedBackgroundPlace(r.tbgk.session, r.tbgk.name) },
				{ name: r.other.name, type: 'agent', place: 'Other' },
			];
		} else {
			// 要件111 契約2・3: one row per tmux session; a session running two agents (the row and its mate) has their child
			// rows right under it; g110-one runs one agent, so it is its session's row only (no row of its own, no child row).
			// The Background attached from a pane (g110-tbg / g110-tbgk) is in its pane's session (契約2 の 2・要件109 契約8).
			const m = r.mates;
			want = [
				{ name: r.one.session, type: 'tmux' },
				{ name: r.two.session, type: 'tmux' },
				{ name: r.tbg.session, type: 'tmux' },
				{ name: r.tbgk.session, type: 'tmux' },
				{ name: r.two.name, type: 'child', parent: r.two.session },
				{ name: m.two.name, type: 'child', parent: r.two.session },
				{ name: r.tbg.name, type: 'child', parent: r.tbg.session },
				{ name: m.tbg.name, type: 'child', parent: r.tbg.session },
				{ name: r.tbgk.name, type: 'child', parent: r.tbgk.session },
				{ name: m.tbgk.name, type: 'child', parent: r.tbgk.session },
				{ name: r.bg.name, type: 'agent', place: 'Background' },
				{ name: r.keep.name, type: 'agent', place: 'Background' },
				{ name: r.other.name, type: 'agent', place: 'Other' },
			];
		}
		const label = (w: Want) => `${w.type}:${w.name}`;
		const listedRows = await waitFor(readRows, (rows) => want.every((w) => rowNamed(rows, w.name, w.type) !== null), 120_000, 500);
		await inWindow(surfaceWindow(), () => shot(`req110s2-${VARIANT}-s0`)).catch(() => undefined);
		fact('S0', 'the rows as read', { rows: listedRows.value });
		judge('S0', `within 120 s the surface lists ${want.map(label).join(', ')}`, listedRows.ok, { rows: describeRows(listedRows.value) });
		for (const w of want) {
			const row = rowNamed(listedRows.value, w.name, w.type);
			if (w.place !== undefined) ready[label(w)] = judge('S0', `${label(w)}: the place “${w.place}”`, row?.place === w.place, { row });
			else if (w.parent !== undefined) ready[label(w)] = judge('S0', `${label(w)}: a child row under the session’s row ${w.parent}`, row?.parent === w.parent, { row });
			else ready[label(w)] = judge('S0', `${label(w)}: the session’s row`, row !== null, { row });
		}
		if (!AGENTS_WINDOW) {
			judge('S0', `${r.one.name} (the only agent of its session) has no row of its own and no child row (要件111 契約2 の 3)`, rowNamed(listedRows.value, r.one.name, 'agent') === null && rowNamed(listedRows.value, r.one.name, 'child') === null, { rows: describeRows(listedRows.value) });
		}
		fact('S0', `${r.badid.name} (id ${r.badid.id}, a shape claude rm is never given)`, { row: rowNamed(listedRows.value, r.badid.name) });
		// The menu of each row: End Session… enabled on the tmux / Background / tmux · Background rows (G8 judges Other's;
		// in the Agents window g110-tbg / g110-tbgk are Background rows). 要件111 契約14・AC-111-12: a tmux session's row has
		// Open・Open and Detach Others・Copy Folder Path・Rename Session…(greyed in an ssh root's window)・End Session….
		for (const w of want.filter((x) => x.name !== r.other.name)) {
			if (!rowNamed(listedRows.value, w.name, w.type)) continue;
			await openMenu(w.name, w.type);
			const menu = await waitFor(readMenu, (m) => m !== null, 5_000, 100);
			const item = menu.value?.find((i) => i.text === END_ITEM) ?? null;
			judge('S0', `${label(w)}: the right-click menu has “${END_ITEM}”, enabled`, !!item && !item.greyed, { menu: menu.value });
			if (w.type === 'tmux') {
				const rename = menu.value?.find((i) => i.text === 'Rename Session…') ?? null;
				judge('S0', `${label(w)}: the items are ${TMUX_ROW_MENU.join(', ')} (要件111 契約14・要件116 の並び)`, JSON.stringify(menu.value?.map((i) => i.text)) === JSON.stringify(TMUX_ROW_MENU), { menu: menu.value });
				judge('S0', `${label(w)}: Rename Session… is greyed in an ssh root’s window (要件108 (d))`, !!rename && rename.greyed, { menu: menu.value });
			}
			await closeMenu();
			await waitFor(readMenu, (m) => m === null, 3_000, 100);
		}
	});

	it('G1: End Session… answered Cancel or anything else ends nothing (AC-110-2)', async function () {
		if (!usable) return this.skip();
		const one = X.rows.one;
		// 要件111 ステージ2: in the panel g110-one is its session's row (its sheet is the tmux one, its end kill-session).
		if (!ready[`${ONE_TYPE}:${one.name}`]) throw new Error(`S0 did not list ${one.name} as a ${ONE_TYPE} row`);
		for (const answer of [CANCEL_BUTTON, null]) {
			const panes = allPanes();
			const rms = rmRuns().length;
			const e = await endRow('G1', one.name, ONE_TYPE, [answer], false);
			judgeSheet('G1', e, one.name, answer);
			await pause(2_000);
			judge('G1', `answered ${JSON.stringify(answer)}: nothing ends (no agents_end_session, no tmux_kill_session)`, e.calls.length === 0 && e.other.length === 0 && (await ipcAfter(0)).every((c) => !ENDS.includes(c.cmd)), { calls: brief(e.calls), other: brief(e.other) });
			judge('G1', `answered ${JSON.stringify(answer)}: no pane of the SSH side changed, ${one.session} is there`, same(allPanes(), panes) && panesOf(one.session) !== null, { before: panes, after: allPanes() });
			judge('G1', `answered ${JSON.stringify(answer)}: no claude rm`, rmRuns().length === rms, { rm: rmRuns() });
			judge('G1', `answered ${JSON.stringify(answer)}: ${one.name} stays`, rowNamed(await readRows(), one.name, ONE_TYPE) !== null);
		}
		// 要件111 ステージ2: a child row's sheet is the agent's one (要件110 契約2), and Cancel ends nothing there either.
		const two = X.rows.two;
		if (!AGENTS_WINDOW && ready[`child:${two.name}`]) {
			const panes = allPanes();
			const e = await endRow('G1', two.name, 'child', [CANCEL_BUTTON], false);
			judgeSheet('G1', e, two.name, CANCEL_BUTTON);
			await pause(2_000);
			judge('G1', `the child row ${two.name} answered Cancel: nothing ends, no pane changed`, e.calls.length === 0 && e.other.length === 0 && same(allPanes(), panes), { other: brief(e.other), before: panes, after: allPanes() });
		}
		const bg = X.rows.bg;
		if (ready[`agent:${bg.name}`]) {
			const e = await endRow('G1', bg.name, 'agent', [CANCEL_BUTTON], false);
			judgeSheet('G1', e, bg.name, CANCEL_BUTTON);
			await pause(2_000);
			judge('G1', `${bg.name} answered Cancel: no agents_end_session, no claude rm, the fake still lists ${bg.id}`, e.calls.length === 0 && e.other.length === 0 && rmOf(bg.id).length === 0 && listed(bg.id), { rm: rmRuns() });
		}
	});

	it('G1R: the real sheet is closed by a real Escape and nothing ends (AC-110-2; only with VELLIS_GATE_REALINPUT)', async function () {
		if (!usable) return this.skip();
		const one = X.rows.one;
		if (!realinput) {
			fact('G1R', 'VELLIS_GATE_REALINPUT is not set: the real sheet and the real Escape are not run (the page answers stand for them in G1)');
			return;
		}
		if (!ready[`${ONE_TYPE}:${one.name}`]) throw new Error(`S0 did not list ${one.name} as a ${ONE_TYPE} row`);
		if (pid === null) {
			environment('G1R', 'the app’s pid is not known (axtool pids-of-exe)');
			return;
		}
		const front = ri(['front', String(pid)])?.[0] ?? null;
		if (!front || front.ok !== true) {
			environment('G1R', 'the app is not frontmost with a key window; nothing is brought to the front, so no real key is sent', { front });
			return;
		}
		const panes = allPanes();
		const rms = rmRuns().length;
		const mark = await ipcMark();
		await inWindow(surfaceWindow(), () => setPass(true));
		try {
			must('G1R', `the ${ONE_TYPE} row of ${one.name} gets the context menu`, await openMenu(one.name, ONE_TYPE));
			await waitFor(readMenu, (m) => m !== null && m.some((i) => i.text === END_ITEM && !i.greyed), 5_000, 100);
			must('G1R', `“${END_ITEM}” is pressed`, await clickMenuItem(END_ITEM));
			const isOurs = (s: Record<string, unknown>) => {
				const buttons = (s.buttons as { title?: string }[] | undefined)?.map((b) => b.title ?? '') ?? [];
				return buttons.includes(END_BUTTON) && buttons.includes(CANCEL_BUTTON);
			};
			const sheet = await waitFor(() => ri(['sheets', String(pid)]) ?? [], (l) => l.some(isOurs), 10_000, 250);
			const ours = sheet.value.find(isOurs) ?? null;
			await shot('req110s2-g1r-sheet').catch(() => undefined);
			if (!judge('G1R', `a real sheet with “${END_BUTTON}” and “${CANCEL_BUTTON}” is shown`, ours !== null, { sheets: sheet.value })) return;
			fact('G1R', 'the sheet', { sheet: ours });
			const front2 = ri(['front', String(pid)])?.[0] ?? null;
			let sent = false;
			if (front2 && front2.ok === true) {
				sent = ri(['key', String(pid), String(KEY_ESCAPE), 'pid']) !== null;
			}
			if (!sent) environment('G1R', 'the real Escape could not be sent (the app is no longer frontmost, or realinput refused)', { front: front2 });
			const gone = await waitFor(() => ri(['sheets', String(pid)]) ?? [], (l) => !l.some(isOurs), 10_000, 250);
			if (sent) judge('G1R', 'the real Escape closes the sheet', gone.ok, { sheets: gone.value });
			if (!gone.ok) {
				// Do not leave the sheet on the screen: press its Cancel (the app's own sheet, AX).
				const pressed = ax(['pressbutton', String(pid), String(ours!.window_index ?? 0), CANCEL_BUTTON]);
				fact('G1R', 'the sheet was closed by its Cancel (axtool pressbutton)', { pressed });
			}
			await pause(3_000);
			judge('G1R', 'nothing ran: no agents_end_session, no tmux_kill_session, no pane changed, no claude rm', (await endsAfter(mark)).length === 0 && same(allPanes(), panes) && rmRuns().length === rms, {
				ipc: brief(await ipcAfter(mark)),
				panes: allPanes(),
			});
		} finally {
			await inWindow(surfaceWindow(), () => setPass(false)).catch(() => undefined);
		}
	});

	it(
		AGENTS_WINDOW
			? 'G2: a tmux row whose session has one pane: that pane closes and the session goes with it (AC-110-3)'
			: 'G2: a tmux session’s row: End Session… ends the whole session with kill-session (要件111 契約14・19, AC-111-12・15)',
		async function () {
			if (!usable) return this.skip();
			const one = X.rows.one;
			if (!ready[`${ONE_TYPE}:${one.name}`]) throw new Error(`S0 did not list ${one.name} as a ${ONE_TYPE} row`);
			const others = allPanes().filter((l) => !l.startsWith(`${one.session} `));
			const rms = rmRuns().length;
			const e = await endRow('G2', one.name, ONE_TYPE, [END_BUTTON], true);
			judgeSheet('G2', e, one.name, END_BUTTON);
			if (AGENTS_WINDOW) judgeAnswer('G2', e, 'ended');
			else judgeKill('G2', e, one.session);
			const gone = await waitFor(() => panesOf(one.session), (p) => p === null, 20_000, 300);
			judge('G2', `the session ${one.session} is gone on the SSH side (its only pane ${one.pane} closed)`, gone.ok, { panes: allPanes() });
			const dead = await waitFor(() => alive(one.pid), (a) => !a, 10_000, 200);
			judge('G2', `its agent (pid ${one.pid}) ended`, dead.ok);
			judge('G2', 'the other sessions keep their panes', same(allPanes(), others), { before: others, after: allPanes() });
			judge('G2', 'no claude rm', rmRuns().length === rms, { rm: rmRuns() });
			await judgeLeaves('G2', one.name, ONE_TYPE);
			ended.push(one.name);
			await inWindow(surfaceWindow(), () => shot(`req110s2-${VARIANT}-g2`)).catch(() => undefined);
		},
	);

	it(
		AGENTS_WINDOW
			? 'G3: a tmux row whose session has two panes: only its pane closes, the session stays (AC-110-3)'
			: 'G3: a child row (its session runs two agents): only its pane closes, the session stays (AC-110-3・AC-111-12)',
		async function () {
			if (!usable) return this.skip();
			const two = X.rows.two;
			if (!ready[`${CHILD_TYPE}:${two.name}`]) throw new Error(`S0 did not list ${two.name} as a ${CHILD_TYPE} row`);
			const before = allPanes();
			const rms = rmRuns().length;
			const e = await endRow('G3', two.name, CHILD_TYPE, [END_BUTTON], true);
			judgeSheet('G3', e, two.name, END_BUTTON);
			judgeAnswer('G3', e, 'ended');
			const closed = await waitFor(() => paneExists(two.pane), (v) => !v, 20_000, 300);
			judge('G3', `the agent’s pane ${two.pane} is closed`, closed.ok, { panes: allPanes() });
			judge('G3', `the session ${two.session} stays with exactly its other pane ${two.other_pane}`, JSON.stringify(panesOf(two.session)) === JSON.stringify([two.other_pane]), { panes: panesOf(two.session) });
			judge('G3', 'no other pane changed', same(allPanes(), panesAfter(before, [two.pane])), { before, after: allPanes() });
			judge('G3', `its agent (pid ${two.pid}) ended`, (await waitFor(() => alive(two.pid), (a) => !a, 10_000, 200)).ok);
			judge('G3', 'no claude rm', rmRuns().length === rms, { rm: rmRuns() });
			await judgeLeaves('G3', two.name, CHILD_TYPE);
			if (!AGENTS_WINDOW && X.rows.mates) {
				const mate = X.rows.mates.two;
				judge('G3', `its mate ${mate.name} (pid ${mate.pid}) still runs`, alive(mate.pid));
				await judgeStays('G3', two.session, 'tmux');
			}
			ended.push(two.name);
		},
	);

	it('G4: a Background row: `claude rm <id>` on the machine, the row leaves (AC-110-4)', async function () {
		if (!usable) return this.skip();
		const bg = X.rows.bg;
		if (!ready[`agent:${bg.name}`]) throw new Error(`S0 did not list ${bg.name} as a Background row`);
		const panes = allPanes();
		const e = await endRow('G4', bg.name, 'agent', [END_BUTTON], true);
		judgeSheet('G4', e, bg.name, END_BUTTON);
		judgeAnswer('G4', e, 'ended');
		const runs = rmOf(bg.id);
		judge('G4', `the fake got “rm ${bg.id}” once, over ssh`, runs.length === 1 && runs[0]!.side === 'ssh', { runs, all: rmRuns() });
		judge('G4', 'no flag was passed (forced.log is empty)', forced().length === 0, { forced: forced() });
		judge('G4', `the fake no longer lists ${bg.id}`, !listed(bg.id));
		judge('G4', 'no pane of the SSH side changed', same(allPanes(), panes), { before: panes, after: allPanes() });
		await judgeLeaves('G4', bg.name, 'agent');
		ended.push(bg.name);
	});

	it('G5: a Background row whose `claude rm` refuses: its one line, nothing removed (AC-110-4)', async function () {
		if (!usable) return this.skip();
		const keep = X.rows.keep;
		if (!ready[`agent:${keep.name}`]) throw new Error(`S0 did not list ${keep.name} as a Background row`);
		const panes = allPanes();
		const e = await endRow('G5', keep.name, 'agent', [END_BUTTON], true);
		judgeSheet('G5', e, keep.name, END_BUTTON);
		judgeAnswer('G5', e, 'notice', keep.refuse);
		judge('G5', `the surface shows the one line “${keep.refuse}”`, e.notice === keep.refuse, { notice: e.notice });
		judge('G5', `the fake got “rm ${keep.id}” once (no flag)`, rmOf(keep.id).length === 1 && forced().length === 0, { all: rmRuns(), forced: forced() });
		judge('G5', `the fake still lists ${keep.id}`, listed(keep.id));
		judge('G5', 'no pane of the SSH side changed', same(allPanes(), panes), { before: panes, after: allPanes() });
		await judgeStays('G5', keep.name, 'agent');
	});

	it(
		AGENTS_WINDOW
			? 'G6: a Background row attached from a pane (the Agents window does not tie it): `claude rm <id>` only, the pane stays (AC-110-4 as shown)'
			: 'G6: a tmux · Background child row: `claude rm <id>` first, then its pane closes (AC-110-5)',
		async function () {
			if (!usable) return this.skip();
			const tbg = X.rows.tbg;
			if (!ready[`${CHILD_TYPE}:${tbg.name}`]) throw new Error(`S0 did not list ${tbg.name} as a ${ATTACHED_KIND} row`);
			const before = allPanes();
			const e = await endRow('G6', tbg.name, CHILD_TYPE, [END_BUTTON], true);
			judgeSheet('G6', e, tbg.name, END_BUTTON);
			judgeAnswer('G6', e, 'ended');
			const runs = rmOf(tbg.id);
			judge('G6', `the fake got “rm ${tbg.id}” once, over ssh (no flag)`, runs.length === 1 && runs[0]!.side === 'ssh' && forced().length === 0, { runs, forced: forced() });
			if (AGENTS_WINDOW) {
				// 要件109 ステージ2 判断の記録 1 / acceptance_req110e ac110_7_an_agents_window_background_row_is_ended_as_it_is_shown:
				// the row is ended as it is shown (a Background row) — `claude rm` only, no pane closes.
				await pause(3_000);
				judge('G6', `no pane of the SSH side changed: the attached pane ${tbg.pane} and the session ${tbg.session} stay`, paneExists(tbg.pane) && same(allPanes(), before), { before, after: allPanes() });
				judge('G6', `its claude attach client (pid ${tbg.client}) still runs (nothing killed it)`, alive(tbg.client));
			} else {
				const atRm = rmPanes(tbg.id);
				judge('G6', `when rm ran, the attached pane ${tbg.pane} was still there (the Background is removed before the pane closes)`, !!atRm && atRm.includes(tbg.pane), { panes_at_rm: atRm });
				const closed = await waitFor(() => paneExists(tbg.pane), (v) => !v, 20_000, 300);
				judge('G6', `then the attached pane ${tbg.pane} is closed`, closed.ok, { panes: allPanes() });
				judge('G6', `the session ${tbg.session} stays with exactly its other pane ${tbg.other_pane}`, JSON.stringify(panesOf(tbg.session)) === JSON.stringify([tbg.other_pane]), { panes: panesOf(tbg.session) });
				judge('G6', 'no other pane changed', same(allPanes(), panesAfter(before, [tbg.pane])), { before, after: allPanes() });
			}
			judge('G6', `the fake no longer lists ${tbg.id}`, !listed(tbg.id));
			await judgeLeaves('G6', tbg.name, CHILD_TYPE);
			if (!AGENTS_WINDOW && X.rows.mates) {
				const mate = X.rows.mates.tbg;
				judge('G6', `its mate ${mate.name} (pid ${mate.pid}) still runs`, alive(mate.pid));
				await judgeStays('G6', tbg.session, 'tmux');
			}
			ended.push(tbg.name);
		},
	);

	it(`G7: a ${ATTACHED_KIND} row whose \`claude rm\` refuses: its one line, the pane stays (${AGENTS_WINDOW ? 'AC-110-4' : 'AC-110-5'})`, async function () {
		if (!usable) return this.skip();
		const tbgk = X.rows.tbgk;
		if (!ready[`${CHILD_TYPE}:${tbgk.name}`]) throw new Error(`S0 did not list ${tbgk.name} as a ${ATTACHED_KIND} row`);
		const panes = allPanes();
		const e = await endRow('G7', tbgk.name, CHILD_TYPE, [END_BUTTON], true);
		judgeSheet('G7', e, tbgk.name, END_BUTTON);
		judgeAnswer('G7', e, 'notice', tbgk.refuse);
		judge('G7', `the surface shows the one line “${tbgk.refuse}”`, e.notice === tbgk.refuse, { notice: e.notice });
		judge('G7', `the fake got “rm ${tbgk.id}” once (no flag)`, rmOf(tbgk.id).length === 1 && forced().length === 0, { all: rmRuns(), forced: forced() });
		await pause(3_000);
		judge('G7', `the pane ${tbgk.pane} and the session ${tbgk.session} stay (no pane changed)`, paneExists(tbgk.pane) && same(allPanes(), panes), { before: panes, after: allPanes() });
		judge('G7', `its claude attach client (pid ${tbgk.client}) still runs`, alive(tbgk.client));
		judge('G7', `the fake still lists ${tbgk.id}`, listed(tbgk.id));
		await judgeStays('G7', tbgk.name, CHILD_TYPE);
	});

	it('G8: an Other row: End Session… is greyed with its reason and starts nothing (AC-110-6)', async function () {
		if (!usable) return this.skip();
		const other = X.rows.other;
		if (!ready[`agent:${other.name}`]) throw new Error(`S0 did not list ${other.name} as an Other row`);
		const panes = allPanes();
		const runs = claudeLog().length;
		const asked = (await inWindow(surfaceWindow(), dialogsAsked)).length;
		const mark = await ipcMark();
		must('G8', `the row of ${other.name} gets the context menu`, await openMenu(other.name, 'agent'));
		const menu = await waitFor(readMenu, (m) => m !== null && m.some((i) => i.text === END_ITEM), 5_000, 100);
		const item = menu.value?.find((i) => i.text === END_ITEM) ?? null;
		await inWindow(surfaceWindow(), () => shot(`req110s2-${VARIANT}-g8-menu`)).catch(() => undefined);
		judge('G8', `“${END_ITEM}” is greyed (aria-disabled), its reason “${CANNOT_END_OTHER}”`, !!item && item.greyed && item.reason === CANNOT_END_OTHER, { menu: menu.value });
		await clickMenuItem(END_ITEM);
		await pause(3_000);
		const dialogs = (await inWindow(surfaceWindow(), dialogsAsked)).slice(asked);
		judge('G8', 'pressing it asks no sheet and sends no agents_end_session nor tmux_kill_session', dialogs.length === 0 && (await endsAfter(mark)).length === 0, { dialogs, ipc: brief(await ipcAfter(mark)) });
		judge('G8', `nothing ran: the process (pid ${other.pid}) lives, no pane changed, the fake ran nothing`, alive(other.pid) && same(allPanes(), panes) && claudeLog().length === runs, { claude_log: claudeLog().slice(runs) });
		judge('G8', `${other.name} stays`, rowNamed(await readRows(), other.name, 'agent') !== null);
	});

	it('G9: a Background row whose id is of another shape: nothing runs on the machine (AC-110-4)', async function () {
		if (!usable) return this.skip();
		const bad = X.rows.badid;
		const row = rowNamed(await readRows(), bad.name, 'agent');
		if (!row) {
			judge('G9', `${bad.name} (id ${bad.id}) is not offered: nothing can be pressed`, true);
			return;
		}
		const panes = allPanes();
		const rms = rmRuns().length;
		await openMenu(bad.name, 'agent');
		const menu = await waitFor(readMenu, (m) => m !== null, 5_000, 100);
		const item = menu.value?.find((i) => i.text === END_ITEM) ?? null;
		fact('G9', `the menu of ${bad.name}`, { menu: menu.value });
		await closeMenu();
		if (!item || item.greyed) {
			judge('G9', `${bad.name}: End Session… is not offered (greyed or absent)`, true, { item });
			return;
		}
		const e = await endRow('G9', bad.name, 'agent', [END_BUTTON], true);
		judge('G9', 'agents_end_session answers without ending (nothing or one line)', !!e.answer && e.answer.ok && bodyOf(e.answer).action !== 'ended', { answer: e.answer && e.answer.body });
		judge('G9', 'nothing ran on the machine: no claude rm, no pane changed', rmRuns().length === rms && same(allPanes(), panes), { rm: rmRuns() });
		judge('G9', `the fake still lists ${bad.id}`, listed(bad.id));
	});

	it('G10: only the fixed commands reached the machine (AC-110-7)', async function () {
		if (!usable) return this.skip();
		judge('G10', 'no flag was ever passed to claude rm (forced.log is empty)', forced().length === 0, { forced: forced() });
		const r = X.rows;
		const ids = [r.bg.id, r.keep.id, r.tbg.id, r.tbgk.id];
		const log = claudeLog();
		judge('G10', `every claude rm is “rm <id>” of ${ids.join(', ')}`, rmRuns().every((x) => ids.some((id) => x.args === `rm ${id}`)), { rm: rmRuns() });
		judge('G10', 'the fake ran nothing else (only agents --json / --version, which it does not log, rm, and the usage bar’s local /cost in the Agents window)', log.every((x) => x.args.startsWith('rm ') || isUsageBarRun(x)), { claude_log: log });
		judge('G10', 'every rm ran over ssh', rmRuns().every((x) => x.side === 'ssh'), { rm: rmRuns() });
		// 要件111 契約17・19: the page sends only the session's name and the true / false of `remote` to end a tmux session.
		const kills = await inWindow(surfaceWindow(), async () => (await readCapturedIpc()).filter((c) => c.cmd === 'tmux_kill_session'));
		const killOk = AGENTS_WINDOW ? kills.length === 0 : kills.length === 1 && JSON.stringify(argsOf(kills[0])) === JSON.stringify({ session: r.one.session, remote: true });
		judge('G10', AGENTS_WINDOW ? 'no tmux_kill_session' : `the only tmux_kill_session is { session: "${r.one.session}", remote: true } (G2)`, killOk, { kills: brief(kills) });
		fact('G10', 'This Mac’s throwaway tmux socket (the app’s TMUX_TMPDIR) — the gate made no server there', { exists: fs.existsSync(X.lsock) });
		fact('G10', 'the rows ended', { ended });
	});

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 && environments.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed, ${environments.length} environment stop(s)`, { fails, environments });
		if (fails.length > 0 || environments.length > 0) throw new Error(`req110s2 gate (${VARIANT}): ${fails.length} judgement(s) failed, ${environments.length} environment stop(s):\n${[...fails, ...environments].join('\n')}`);
	});
});
