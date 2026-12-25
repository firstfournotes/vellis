import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitEvent,
	emitMenu,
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
 * 要件108 ステージ2 AC-108-11 (docs/requirements/req-108.md 契約11〜14・12b; AC-108-8・9・10・12 as the device sees them):
 * the Sessions panel (it was the AGENTS panel) of a window whose root is on an SSH machine, and a remote row of the Agents window, on a real device,
 * driven against the live webviews of a webdriver build (`scripts/gate-device/run-gate-spec.sh req108s2 panel|agents-window`).
 * The machine is the disposable sshd on 127.0.0.1 (scripts/e2e-sshd.sh, alias `vellis-e2e`); the app runs in that sshd's
 * fake home. No operator and no real input: rows and buttons are clicked in the page (`element.click()`, events), the Agents
 * window's rows by webdriver; axtool only reads which application is in front (never presses).
 *
 * 要件111 で書き換え (docs/requirements/req-111.md 契約1・2・4・7・11・14・15、AC-111-1・3・4・6・11・12・13): the Agents
 * panel and the TMUX panel became one panel `sessions` (SESSIONS; src/components/SessionsPanel.svelte; the Sidebar's slot
 * `panel-sessions`). One row per tmux session (`tmux-row-<id>`: its kind, and — while an agent runs in it — that agent's
 * state; the agent's name only when it is not the session's name, 要件113 契約5) and one row per agent outside tmux
 * (`agents-row-<key>`, as the Agents panel's row: state, name, kind, folder, place). So g108-agent (the agent in the SSH
 * side's tmux session g108-agent) is no longer a row of its own: it is the session g108-agent's row (Claude Code, its
 * state), opened like any tmux session's row. The “+” menu is Claude Code / Codex / Terminal and a choice makes the
 * session WITHOUT asking a name (the name field and `agent_panel_new_session` are gone from the page: it sends
 * `tmux_new_session { name: '', launch }`, Rust names it with the root's folder name, then `-2`…). A session's tab is titled
 * with the name alone (it was `tmux: <name>`; a machine's tab keeps the tooltip `tmux: <name> on <host>`); a claude-attach
 * tab stays `claude: <name>`. The Agents window is not changed (契約15) but for its tmux tab's title.
 *
 * Fixtures (scripts/gate-device/req108s2-fixtures.sh; the values are in `<base>/expect.json`): the SSH side's fake `claude`
 * (`$HOME/.local/bin/claude`, the first claude on the remote's login-shell PATH — checked over ssh before the app starts)
 * lists over ssh, and only over ssh (This Mac gets []):
 *   g108-agent    pid = a `sleep` under the agent's pane (window 1 `agent`, pane 1) of the SSH side's tmux session g108-agent;
 *                 cwd <root>/src, busy                                   → in the row of the tmux session g108-agent
 *                                                                          (Claude Code · ● Working · its folder `.`)
 *   g108-bg       no pid, background, id bg108a, cwd <root>, permission  → ◆ Needs permission · Background · .
 *   g108-outside  background, cwd <home>/w/proj108-other (the start of the name only)   → not in the panel
 *   g108-other    pid = a `sleep` whose parent is launchd (outside tmux), cwd <root>/docs, idle → ○ Idle · Other · docs
 *   g108-nocwd    background, no cwd                                     → not in the panel
 *   g108-wt       no pid, background, id bg108wt, cwd <home>/w/proj108-wt — a worktree of the root OUTSIDE it (a real
 *                 `git worktree add`); its row's root is the root (要件94 契約16), its cwd is not under it (Issue #1022)
 *                                                                        → ○ Idle · Background · proj108-wt + the worktree mark
 * Before any press window 0 of g108-agent and pane 0 of window 1 are the active ones (the agent's pane is `0 0`).
 * The fake claude needs PATH as an npm claude does (`#!/usr/bin/env vl108-node`, vl108-node only in <base>/nodebin, which the
 * login shells' PATH has and sshd's default PATH has not): over ssh it starts only when the read's PATH is put before it.
 * `claude attach <id>` logs one line (time, ssh|local, PWD, arguments) and stays like a client; `claude` without arguments (the
 * "+" types it in the new pane) logs one line and adds a row `g108-made` (its own pid, its PWD) to the list, and stays.
 *
 * Variant `panel` (the root ssh://vellis-e2e<home>/w/proj108; the machine is NOT in agents.remoteHosts — 契約11 reads it
 * without registration). What is judged (one JSON line per judgement in `$VELLIS_GATE_OUT/req108s2-report.jsonl`; `pass` true
 * / false, a line without `pass` is a fact, `environment` = the environment stopped that gate — never green):
 *  - G1 (契約11・AC-108-8・Issue #1022・要件111 契約2・4) the panel lists exactly the tmux session g108-agent (its row:
 *       Claude Code, ● Working, the session's folder `.`, the agent's name not repeated) and the agents outside tmux
 *       g108-bg, g108-other and g108-wt (not g108-outside, not g108-nocwd; no row of its own for the agent g108-agent),
 *       each with its state, kind, place and folder; g108-wt (the worktree outside the root) with the folder `proj108-wt`
 *       and the worktree mark, the others without the mark; no `Agents are not available for remote folders.`, no line,
 *       "+" enabled; `agent_panel_list` answers remote, no failure, and `worktrees` = { <g108-wt's key>: `~/w/proj108-wt` }
 *       (only the listed row in a worktree); the machine is not registered (agents_ssh_hosts). The panel reads the
 *       machine again on its own (契約14 = 契約7: every 5 s while shown and the window is in front): at least two remote
 *       `claude agents --json` runs within 12 s
 *       ※(要件109 契約3・8・AC-109-3・6) g108-bg and g108-wt (Background, attached from no pane of the machine) carry the
 *       mark `Outside tmux` with its hint; g108-other (Other) does not
 *  - G2 (契約12・AC-108-9 tmux・要件111 契約11) a press on the row of g108-agent: one tab `g108-agent` (its tooltip
 *       `tmux: g108-agent on vellis-e2e`) in front, `tmux_open` asks for it on vellis-e2e, the SSH side's server has a
 *       client on that session (attached through `ssh -t vellis-e2e '<tmux>' -u attach-session -t '<ID>'`, the logging
 *       wrapper); the agent's window and pane after the press are a fact only (要件111 契約14: the session's row is Open =
 *       `tmux_open` and does not choose the agent's pane; before 要件111 this was judged `1 1`); pressed again with another
 *       tab in front: that tab comes to the front, no tab is added, no new attach, no new client
 *  - G3 (要件109 契約4・8・AC-109-4・6・AC-108-9 Background; before 要件109 ステージ2 a claude-attach tab, 契約12 (j)) a press
 *       on the agent's row g108-bg (outside tmux): `agent_panel_open` answers tmux g108-bg with host vellis-e2e (not attach;
 *       the name is the Background's own name, 要件113 契約2, asked of no one: 要件111 追補a の 1); the SSH side gains
 *       exactly that session, its #{session_path} is the root; one tab `g108-bg` (the name alone, its tooltip
 *       `tmux: g108-bg on vellis-e2e`; 要件111 契約11・19) in front with a client on it (the wrapper's
 *       `ssh -t vellis-e2e '<tmux>' -u attach-session -t '<ID>'`); no claude_attach_open and no `… claude attach` line; the
 *       fake got `attach bg108a` once, in the root (typed into the new session's shell); ※ by the next read g108-bg is in
 *       the row of the tmux session g108-bg (要件111 契約2 の 2・契約4・AC-111-3: Claude Code, its state ◆ Needs
 *       permission, the folder `.`, its name not repeated, no `· Background` in the Sessions panel — 要件111 判断の記録
 *       ステージ1 の 16) and no agent's row g108-bg is left (before 要件111 the agent's row showed `tmux · Background`);
 *       ※ pressed again — now the tmux session's row g108-bg (Open): that tab in front, no tab and no session added, no
 *       second attach
 *  - G4 (契約12・AC-108-9 other) a press on g108-other: `Running in Other — it can't be shown here.` in the panel, no tab
 *       added, no attach, no ssh
 *  - G5 (契約13・AC-108-10・契約14・要件111 契約3・7・AC-111-2・6) "+" ▸ Claude Code (the menu: Claude Code / Codex /
 *       Terminal): no name is asked (no text field), `tmux_new_session` asked with { name: '', launch: claude } (no
 *       `agent_panel_new_session`) answers the default name (the root's folder name `proj108` among the SSH side's
 *       sessions); the SSH side gains exactly that session, its #{session_path} is the root; a tab `<name>` (its tooltip
 *       `tmux: <name> on vellis-e2e`) is in front with a client on it; the fake claude is started once in the root with no
 *       argument; within 10 s of that start (the next 5-second read) the session's row is Claude Code with the agent's
 *       name g108-made beside the session's name, and g108-made has no row of its own
 *  - G8 (Issue #1022・要件109 契約8) a press on g108-wt (the worktree outside the root): as G3 — the session g108-wt is made
 *       in the root (not in the worktree: the root's window makes it, AC-109-4), its tab `g108-wt` in front, the fake got
 *       `attach bg108wt` once there; ※ by the next read g108-wt is in the row of the tmux session g108-wt (Claude Code,
 *       ○ Idle, the folder `.` — the session's front pane is in the root —, no agent's row g108-wt left); again (the tmux
 *       session's row): nothing added
 *  - G7 (契約14 = 契約8・AC-108-5) the sshd is stopped: the panel shows exactly one line — the failure `agent_panel_list`
 *       answered, or the one `tmux_list` answered (要件111: the panel reads both and shows the machine's failure once) —
 *       instead of the rows, no row is left (neither a session's nor an agent's), "+" is greyed
 * Variant `agents-window` (agents.remoteHosts = [vellis-e2e]; the first window's root is ssh://vellis-e2e<home>/w/elsewhere,
 * so the rows' root ssh://vellis-e2e<home>/w/proj108 has no window yet):
 *  - S0 the Agents window (agents_show_window, the command Window ▸ Agents runs) lists g108-agent, g108-bg, g108-other on
 *       the machine vellis-e2e in the card proj108; g108-wt (the worktree outside the root) is in that card too (Issue #1022)
 *  - G6 (契約12b・AC-108-12) a) g108-agent: agents_open_root answers `opened`, exactly one document window is added on
 *       ssh://vellis-e2e<root>, in front; there a `g108-agent` tab (要件111 契約11: the name alone) is in front, a client on
 *       that session on the SSH side, the agent's window and pane active, the ssh -t attach. b) g108-bg (要件109 契約8;
 *       before it a claude-attach tab): `focused`, no window added, that window in front with a `g108-bg` tab (the name
 *       alone, 要件111 契約11) in front, the SSH side gains exactly the session g108-bg in the root, the fake got
 *       `attach bg108a` once there, the wrapper's `-u attach-session` line and no `… claude attach` line. c) g108-agent
 *       again and d) g108-bg again: `focused`, the tab comes to the front, none is added, no new client / attach / session.
 *       e) g108-other: `focused`, the one line `Running in Other — it can't be shown here.` in that window's Sessions
 *       panel, no tab. f) g108-wt (Issue #1022: its cwd is the worktree outside the root, its root the root): `focused`
 *       (the remote row never picks a worktree's window), that window in front with a `g108-wt` tab in front, the session
 *       g108-wt made in the root, the fake got `attach bg108wt` once there, no window added, no one line in that window's
 *       panel
 *  - the last `it` fails when any judgement failed or any gate was stopped by the environment
 *
 * The user's environment is not touched: every tmux command here runs with `-S <a socket under the base>` (refused otherwise)
 * and without TMUX / TMUX_PANE; the app's tmux uses TMUX_TMPDIR=<base>/ltmux and the shell over the sshd TMUX_TMPDIR=<base>/rtmux
 * (checked by the fixtures over ssh, and the sshd's config again here); ssh only reaches 127.0.0.1's disposable sshd with the
 * disposable config / known_hosts / key; no real claude / codex runs (the app's PATH has no folder with one, its login shell
 * and the remote's first claude are the fake); nothing is pressed by real input and no AX press is made; nothing of the user's
 * is brought to the front (agents_show_window shows the app's own Agents window only). A locked screen stops the run before
 * anything (run-gate-spec.sh, and again here).
 *
 * Build and run (from the repository root; tauri-webdriver on PATH: `cargo install tauri-webdriver`):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   out=/private/tmp/vellis-gate108s2 && mkdir -p "$out"
 *   cp src-tauri/target/debug/vellis "$out/vellis-gate108s2"
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o "$out/axtool"
 *   export VELLIS_GATE_BIN="$out/vellis-gate108s2" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_OUT="$out"
 *   scripts/gate-device/run-gate-spec.sh req108s2 panel
 *   scripts/gate-device/run-gate-spec.sh req108s2 agents-window
 *   rm -f ~/Library/Preferences/vellis-gate108s2.plist   # the copy's AppKit defaults (lib.sh)
 * Up to the app's launch only (no build, no app): `scripts/gate-device/req108s2-fixtures.sh selftest`.
 * Runs only under run-gate-spec.sh (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Not run on a device when written
 * (2026-12-13): the red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'panel';
const AGENTS_WINDOW = VARIANT === 'agents-window';
const REPORT = 'req108s2-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ108S2_BASE ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const sshdDir = process.env.VELLIS_E2E_SSHD_DIR ?? '';
const appTmuxTmp = process.env.TMUX_TMPDIR ?? '';
const appRootUri = process.env.VELLIS_E2E_SSH_URI ?? '';

/** `<base>/expect.json` (req108s2-fixtures.sh). */
interface Expect {
	variant: string;
	base: string;
	home: string;
	alias: string;
	proj: string;
	proj_src: string;
	proj_docs: string;
	other: string;
	elsewhere: string;
	/** Issue #1022: the root's worktree outside it (<home>/w/proj108-wt). */
	wt: string;
	wt_row: string;
	wt_id: string;
	/** The worktree's folder as the rows' cwd are written (`~/w/proj108-wt`). */
	wt_display: string;
	/** The folder cell of its row (`proj108-wt`). */
	wt_folder: string;
	ltmux: string;
	rtmux: string;
	lsock: string;
	rsock: string;
	tmux: string;
	remote_tmux: string;
	remote_claude: string;
	ssh_log: string;
	claude_log: string;
	agents_calls: string;
	/** The fake's attaches: one line `<id>\t<the PATH it got>` each. */
	attach_paths: string;
	/** The folder of the fake's interpreter (in the login shells' PATH only). */
	node_bin: string;
	/** The remote's login-shell PATH as the fixtures found it over ssh (the read's PATH is built the same way). */
	remote_path: string;
	probe: string;
	sshd_dir: string;
	sshd_port: string;
	config: string;
	settings: string;
	settings_text: string;
	which_claude: string;
	root_uri: string;
	proj_uri: string;
	agent: { session: string; window: string; pane: string; pane_pid: number; pid: number };
	bg_id: string;
	other_pid: number;
	remote_names: string[];
	under_root: string[];
	outside: string[];
}
let X: Expect;

const S_AGENT = 'g108-agent';
const S_BG = 'g108-bg';
const S_OTHER = 'g108-other';
const S_MADE = 'g108-made';
/** Issue #1022: the background session in the worktree outside the root. */
const S_WT = 'g108-wt';
/** The agents' rows under the root the later gates need (G1 lets G2〜G5 run when these are listed, with or without g108-wt). */
const UNDER_ROOT_S2 = [S_AGENT, S_BG, S_OTHER];
/** 要件111 契約2: the SSH side's tmux sessions under the root (one row each); the agent g108-agent is in g108-agent's row. */
const TMUX_UNDER_ROOT = [S_AGENT];
const MAIN = 'main';
const AGENTS = 'agents';

// The words and events of the product.
/** Rust agent_panel::cannot_show_message("Other") (the dash is U+2014). */
const OTHER_NOTICE = "Running in Other — it can't be shown here.";
/** $lib/agents/agent-panel AGENTS_PANEL_REMOTE_MESSAGE: must no longer show in an ssh root's window. */
const AGENTS_PANEL_REMOTE_MESSAGE = 'Agents are not available for remote folders.';
const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';
/** 要件111 契約1: the one panel `sessions` (View ▸ Panels ▸ Sessions; it replaced `agents` and `tmux`). */
const SESSIONS_PANEL_ID = 'sessions';
const MENU_NEW_TAB_EVENT = 'menu_new_tab';
/** 要件111 契約7: the kind menu of “+”, in this order ($lib/tmux-panel TMUX_LAUNCH_LABELS). */
const CLAUDE_CODE_LABEL = 'Claude Code';
const CODEX_LABEL = 'Codex';
const TERMINAL_LABEL = 'Terminal';
/**
 * $lib/layout/tab-content tmuxTabTitle (要件111 契約11 (j): the name alone). (要件109 ステージ2: no press of this gate makes
 * a claude-attach tab any more — the Background rows are attached inside the machine's tmux, so every tab here is a
 * session's tab.)
 */
const sessionTabTitle = (session: string) => session;
/** $lib/layout/tab-content TMUX_KIND.tooltip: a machine's session tab keeps this tooltip (not its title). */
const remoteTabTooltip = (session: string) => `tmux: ${session} on ${X.alias}`;
/** Rust default_tmux_session_name (要件111 (f)): the root's folder name, or the first of `-2`, `-3`… no session has. */
function defaultSessionName(folder: string, existing: string[]): string {
	if (!existing.includes(folder)) return folder;
	for (let n = 2; ; n++) if (!existing.includes(`${folder}-${n}`)) return `${folder}-${n}`;
}
/** $lib/agents/snapshot OUTSIDE_TMUX_MARK / OUTSIDE_TMUX_HINT (要件109 契約3 (g)): a Background row attached from no pane. */
const OUTSIDE_TMUX_MARK = 'Outside tmux';
const OUTSIDE_TMUX_HINT = 'Not attached in tmux. Claude Code stops this session after a while with nothing attached. Click to attach it in a new tmux session.';
/** 契約14 (= 契約7): the panel of an ssh root reads its machine every 5 s; a new row is there by the next read. */
const NEXT_READ_MS = 10_000;
const CAPTURE = ['agent_panel_list', 'tmux_list', 'agent_panel_open', 'agent_panel_new_session', 'tmux_new_session', 'tmux_open', 'claude_attach_open', 'set_root'];

/**
 * What each row under the root shows (the expected values, not read from the implementation). 要件111 契約4: a tmux
 * session's row = its kind, (an agent's) state, name, folder (the session's: its front pane's, relative to the root — the
 * fixtures' active pane is window `main`'s in the root, so `.`), no place; an agent's row outside tmux = req-102 契約6's
 * cells (state, name, kind, folder, place).
 */
const TMUX_WANT: Record<string, { status: string; folder: string; kind: string }> = {
	[S_AGENT]: { status: '● Working', folder: '.', kind: 'Claude Code' },
};
const AGENT_WANT: Record<string, { status: string; place: string; folder: string; kind: string; outsideTmux: boolean }> = {
	[S_BG]: { status: '◆ Needs permission', place: 'Background', folder: '.', kind: 'Claude Code', outsideTmux: true },
	[S_OTHER]: { status: '○ Idle', place: 'Other', folder: 'docs', kind: 'Claude Code', outsideTmux: false },
	/** Issue #1022: the worktree's folder name (要件106 契約2 の 2) and the worktree mark. */
	[S_WT]: { status: '○ Idle', place: 'Background', folder: 'proj108-wt', kind: 'Claude Code', outsideTmux: true },
};
/**
 * ※ 要件109 契約1・8 (AC-109-1・4・6) in the Sessions panel (要件111 契約2 の 2・契約4・AC-111-3; 要件113 契約2・7): once a
 * Background row is attached from the pane of the tmux session its press made (named with the Background's name), it is
 * that session's row — the kind and state are the Background's, its name is not repeated (the same as the session's), the
 * folder is the session's front pane's (made in the root: `.`), and the panel shows no `· Background` (要件111 判断の記録
 * ステージ1 の 16: the Agents panel's place `tmux: <name> · Background` is not a cell of a session's row).
 */
const ATTACHED_WANT: Record<string, { status: string; folder: string; kind: string }> = {
	[S_BG]: { status: AGENT_WANT[S_BG]!.status, folder: '.', kind: 'Claude Code' },
	[S_WT]: { status: AGENT_WANT[S_WT]!.status, folder: '.', kind: 'Claude Code' },
};

const pause = (ms: number) => browser.pause(ms);
const sorted = (xs: string[]) => [...xs].sort();
const same = (a: string[], b: string[]) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const trimSlash = (s: string) => s.replace(/\/+$/, '');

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
async function safe<T>(read: () => Promise<T>, fallback: T): Promise<T> {
	try {
		return await read();
	} catch {
		return fallback;
	}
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
function tmuxOr(args: string[]): string {
	try {
		return tmux(args).trim();
	} catch (e) {
		return `ERROR: ${String(e)}`;
	}
}
interface ServerSession {
	id: string;
	name: string;
	path: string;
}
function serverSessions(): ServerSession[] {
	try {
		return tmux(['list-sessions', '-F', '#{session_id}\t#{session_path}\t#{session_name}'])
			.split('\n')
			.filter(Boolean)
			.map((l) => {
				const [id, p, ...rest] = l.split('\t');
				return { id: id ?? '', path: p ?? '', name: rest.join('\t') };
			});
	} catch {
		return [];
	}
}
const sessionOn = (name: string) => serverSessions().find((s) => s.name === name) ?? null;
/** The clients the SSH side's server has on the session `id`; [] when it cannot be read. */
function clientsOf(id: string): string[] {
	try {
		return tmux(['list-clients', '-t', id, '-F', '#{client_name}']).split('\n').filter(Boolean);
	} catch {
		return [];
	}
}
/** `#{window_active} #{pane_active}` of the agent's pane. */
const agentActive = () => tmuxOr(['display-message', '-p', '-t', X.agent.pane, '#{window_active} #{pane_active}']);
/** Setup: window 0 and pane 0 of the agent's window are the active ones again (the agent's pane `0 0`). */
function resetAgentFocus(): string {
	tmuxOr(['select-pane', '-t', `${X.agent.session}:agent.0`]);
	tmuxOr(['select-window', '-t', `${X.agent.session}:0`]);
	return agentActive();
}

// --- the logs of the fixtures ----------------------------------------------------------------------

function linesOf(file: string): string[] {
	try {
		return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
	} catch {
		return [];
	}
}
/** The lines the `ssh` wrapper of the login shell logged ("$*" of each `ssh` the app's terminals ran). */
const sshLog = () => linesOf(X.ssh_log);
interface ClaudeRun {
	t: number;
	side: string;
	pwd: string;
	args: string;
}
/** The fake claude's starts: `attach <id>` and the start without arguments (time \t ssh|local \t PWD \t arguments). */
const claudeLog = (): ClaudeRun[] =>
	linesOf(X.claude_log).map((l) => {
		const [t, side, pwd, ...rest] = l.split('\t');
		return { t: Number(t), side: side ?? '', pwd: pwd ?? '', args: rest.join('\t') };
	});
const attachesOf = (id: string) => claudeLog().filter((r) => r.args === `attach ${id}`);
const startsOf = () => claudeLog().filter((r) => r.args === '');
/** `claude agents --json` runs (time, side), one line each. */
const agentsCalls = () =>
	linesOf(X.agents_calls).map((l) => {
		const [t, side] = l.split(' ');
		return { t: Number(t), side: side ?? '' };
	});

/** The wrapper logs "$*": `-t`, the host, and the remote command as one word: '<tmux>' -u attach-session -t '<ID>'. */
function isTmuxAttachLine(line: string, id: string): boolean {
	const prefix = `-t ${X.alias} '/`;
	const suffix = `' -u attach-session -t '${id}'`;
	return line.startsWith(prefix) && line.endsWith(suffix) && !line.slice(prefix.length - 1, -suffix.length).includes("'");
}
/**
 * 契約12 (j) + /code-review 2 回目の指摘1: `exec ssh -t '<host>' 'PATH='\''<path>'\'' '\''<claude>'\'' attach …'` → the wrapper
 * logs `-t <host> PATH='<the read's PATH>' '<claude>' attach '<id>'`. The PATH (no quote in the gate's folders) must hold the
 * fake's interpreter folder <base>/nodebin.
 */
function isClaudeAttachLine(line: string, id: string): boolean {
	const prefix = `-t ${X.alias} PATH='`;
	const suffix = `' '${X.remote_claude}' attach '${id}'`;
	if (!line.startsWith(prefix) || !line.endsWith(suffix) || line.length < prefix.length + suffix.length) return false;
	const value = line.slice(prefix.length, line.length - suffix.length);
	return value.length > 0 && !value.includes("'") && value.split(':').includes(X.node_bin);
}
const claudeAttachWant = (id: string) => `-t ${X.alias} PATH='<…:${X.node_bin}:…>' '${X.remote_claude}' attach '${id}'`;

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
/** The frontmost application's pid (NSWorkspace; no permission needed). */
function frontmostPid(): number | null {
	const p = Number(ax(['frontmost'])?.[0]?.pid);
	return Number.isInteger(p) && p > 0 ? p : null;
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
const isDoc = (h: string) => h === MAIN || /^vellis-\d+$/.test(h);
async function docWindows(): Promise<string[]> {
	return (await browser.getWindowHandles()).filter(isDoc).sort();
}
/** Whether the app says its window `label` is its key window (`plugin:window|is_focused`, asked from main). */
async function isFocused(label: string): Promise<boolean | null> {
	const r = await inWindow(MAIN, () => invokeFromPage<boolean>('plugin:window|is_focused', { label }));
	return r.ok && typeof r.value === 'boolean' ? r.value : null;
}
/**
 * Judge "the window `label` comes to the front" (the app's key window within 8 s). When it does not and the screen is
 * locked or another application holds the front, that is the environment's stop, not a failure.
 */
async function judgeFront(gate: string, what: string, label: string): Promise<void> {
	const r = await waitFor(() => isFocused(label), (v) => v === true, 8_000, 300);
	if (r.ok) {
		judge(gate, `${what} is the app’s key window (plugin:window|is_focused)`, true);
		return;
	}
	const front = frontmostPid();
	const extra = { focused: r.value, frontmost_pid: front, app_pid: pid };
	if (screenLocked()) environment(gate, `the screen is locked: whether ${what} came to the front cannot be read`, extra);
	else if (front !== null && pid !== null && front !== pid) environment(gate, `another application holds the front: whether ${what} came to the front cannot be read`, extra);
	else judge(gate, `${what} is the app’s key window (plugin:window|is_focused)`, false, extra);
}
interface WindowSnap {
	label: string;
	root: string | null;
	initialPath: string | null;
}
async function listWindows(): Promise<WindowSnap[]> {
	const r = await inWindow(MAIN, () => invokeFromPage<WindowSnap[]>('__test_list_windows'));
	return r.value ?? [];
}

// --- a document window's page ------------------------------------------------------------------------

interface TabInfo {
	id: string;
	title: string;
	/** The tab's title attribute (its tooltip; null when none). */
	tooltip: string | null;
	selected: boolean;
	group: string;
	focused: boolean;
}
async function tabs(): Promise<TabInfo[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('.group[data-group-id] .tab-strip .tab[data-tab-id]')).map((el) => {
			const g = el.closest<HTMLElement>('.group[data-group-id]');
			return {
				id: el.dataset.tabId ?? '',
				title: (el.querySelector('.tab-title')?.textContent ?? '').trim(),
				tooltip: el.getAttribute('title'),
				selected: el.getAttribute('aria-selected') === 'true',
				group: g?.dataset.groupId ?? '',
				focused: g?.dataset.focused === 'true',
			};
		}),
	);
}
const frontTab = (list: TabInfo[]) => list.find((t) => t.focused && t.selected) ?? null;
const titled = (list: TabInfo[], title: string) => list.filter((t) => t.title === title);
const sameTabs = (a: TabInfo[], b: TabInfo[]) => a.length === b.length && a.every((x) => b.some((y) => y.id === x.id));

/** Put a tab other than `tabId` in front (File ▸ New Tab's event in the current window), so "comes to the front" means something. */
async function anotherTabInFront(gate: string, tabId: string): Promise<void> {
	await emitMenu(MENU_NEW_TAB_EVENT);
	const other = await waitFor(tabs, (list) => frontTab(list) !== null && frontTab(list)!.id !== tabId, 10_000);
	if (!other.ok) environment(gate, 'File ▸ New Tab’s event did not put another tab in front', { tabs: other.value });
}

interface PanelRow {
	key: string;
	/** 要件111 契約2: a tmux session's row (`tmux-row-<id>`) or an agent's row (`agents-row-<key>`: outside tmux, or a child). */
	type: 'tmux' | 'agent';
	/** tmux: the session's name; agent: the agent's name. */
	name: string;
	/** The state (tmux: of the agent in it, '' for Terminal; agent: its own). */
	status: string;
	/** The kind's words (`Claude Code` / `Codex` / `Terminal`; the mark before them left out). */
	kind: string;
	folder: string;
	/** agent: its place (`Background`, `Other`…); tmux: '' (a session's row has none). */
	place: string;
	/** tmux: the agent's name beside the session's (`.session-agent-name`; '' when not shown: the same name). */
	agentName: string;
	/** The worktree mark (`agents-worktree-<key>`, 要件106 契約2) is in the row. */
	worktree: boolean;
	/** 要件109 契約3: the mark `agents-outside-tmux-<key>` (its words and its hint, the title attribute); null when none. */
	outsideTmux: { text: string; hint: string | null } | null;
	/** All the row's words (collapsed). */
	text: string;
}
interface PanelView {
	present: boolean;
	rows: PanelRow[];
	/** Every line the panel shows: each `.sessions-line` (the agents' notice, the failure, the one line of a press, tmux-error, the empty line) and each line of `tmux-notice`. */
	lines: string[];
	notice: string | null;
	clickNotice: string | null;
	empty: string | null;
	plusDisabled: boolean | null;
	launchMenu: { text: string; enabled: boolean }[] | null;
	/** The text fields in the panel (要件111 (f): none while making a session — no name is asked). */
	textFields: number;
	text: string;
}
const PANEL_SECTION = '[data-testid="panel-sessions"]';
const PANEL = `${PANEL_SECTION} .sessions-panel`;
async function readPanel(): Promise<PanelView> {
	return browser.execute((sectionSel) => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const section = document.querySelector(sectionSel);
		const panel = section?.querySelector('.sessions-panel') ?? null;
		const text = (sel: string) => {
			const el = panel?.querySelector(sel);
			return el ? collapse(el.textContent) : null;
		};
		const kindOf = (el: Element | null) => {
			const all = collapse(el?.textContent);
			const mark = collapse(el?.querySelector('.session-kind-mark')?.textContent);
			return mark && all.startsWith(mark) ? all.slice(mark.length).trim() : all;
		};
		const rows = panel
			? Array.from(panel.querySelectorAll<HTMLElement>('.sessions-list .session-row[data-testid^="tmux-row-"], .sessions-list .session-row[data-testid^="agents-row-"]')).map((b) => {
					const testid = b.getAttribute('data-testid') ?? '';
					const tmux = testid.startsWith('tmux-row-');
					return {
						key: testid.replace(/^(tmux|agents)-row-/, ''),
						type: (tmux ? 'tmux' : 'agent') as 'tmux' | 'agent',
						name: collapse(b.querySelector(tmux ? '.tmux-row-name' : '.agents-row-name')?.textContent),
						status: collapse(b.querySelector(tmux ? '[data-testid^="session-status-"]' : '[data-testid^="agents-status-"]')?.textContent),
						kind: kindOf(b.querySelector('[data-testid^="session-kind-"]')),
						folder: collapse(b.querySelector(tmux ? '.tmux-row-folder' : '.agents-row-folder')?.textContent),
						place: tmux ? '' : collapse(b.querySelector('.agents-row-place')?.textContent),
						agentName: tmux ? collapse(b.querySelector('.session-agent-name')?.textContent) : '',
						worktree: b.querySelector('[data-testid^="agents-worktree-"]') !== null,
						outsideTmux: (() => {
							const m = b.querySelector('[data-testid^="agents-outside-tmux-"]');
							return m ? { text: collapse(m.textContent), hint: m.getAttribute('title') } : null;
						})(),
						text: collapse(b.textContent),
					};
				})
			: [];
		const menu = panel?.querySelector('.sessions-menu-launch[role="menu"]');
		const plus = panel?.querySelector<HTMLButtonElement>('[data-testid="sessions-new"]') ?? null;
		const noticeLines = panel ? Array.from(panel.querySelectorAll('[data-testid="tmux-notice"] p')).map((e) => collapse(e.textContent)) : [];
		return {
			present: panel !== null,
			rows,
			lines: panel ? [...Array.from(panel.querySelectorAll('.sessions-line')).map((e) => collapse(e.textContent)), ...noticeLines] : [],
			notice: text('[data-testid="agents-notice"]'),
			clickNotice: text('[data-testid="agents-click-notice"]'),
			empty: text('[data-testid="sessions-empty"]'),
			plusDisabled: plus ? plus.disabled : null,
			launchMenu: menu ? Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).map((b) => ({ text: collapse(b.textContent), enabled: !b.disabled })) : null,
			textFields: panel ? panel.querySelectorAll('input[type="text"], textarea').length : 0,
			text: collapse(section?.textContent),
		};
	}, PANEL_SECTION);
}
const rowNames = (v: PanelView) => v.rows.map((r) => r.name);
const rowsOf = (v: PanelView, type: 'tmux' | 'agent') => v.rows.filter((r) => r.type === type);
const rowOf = (v: PanelView, name: string, type?: 'tmux' | 'agent') => v.rows.find((r) => r.name === name && (type === undefined || r.type === type)) ?? null;

/** The Sessions panel is shown in the current window (View ▸ Panels ▸ Sessions's event when it is not). */
async function ensurePanel(gate: string): Promise<PanelView> {
	let v = await readPanel();
	if (!v.present) {
		await emitEvent(MENU_TOGGLE_PANEL_EVENT, SESSIONS_PANEL_ID);
		v = (await waitFor(readPanel, (x) => x.present, 10_000)).value;
	}
	must(gate, 'the Sessions panel is shown in the window', v.present);
	return v;
}
/** Hide and show the panel again (the panel reads its machine at once when it is shown again). */
async function togglePanelTwice(): Promise<void> {
	await emitEvent(MENU_TOGGLE_PANEL_EVENT, SESSIONS_PANEL_ID);
	await waitFor(readPanel, (x) => !x.present, 5_000);
	await emitEvent(MENU_TOGGLE_PANEL_EVENT, SESSIONS_PANEL_ID);
	await waitFor(readPanel, (x) => x.present, 5_000);
}
/** Press the panel's row named `name` — a tmux session's row by its session name, an agent's row by its name (a click in the page). */
async function pressRow(name: string, type: 'tmux' | 'agent'): Promise<boolean> {
	return browser.execute(
		(sel, n, t) => {
			const rowSel = t === 'tmux' ? 'button.session-row[data-testid^="tmux-row-"]' : 'button.session-row[data-testid^="agents-row-"]';
			const nameSel = t === 'tmux' ? '.tmux-row-name' : '.agents-row-name';
			const row = Array.from(document.querySelectorAll<HTMLElement>(`${sel} ${rowSel}`)).find((b) => (b.querySelector(nameSel)?.textContent ?? '').trim() === n);
			if (!row) return false;
			row.click();
			return true;
		},
		PANEL,
		name,
		type,
	);
}
async function clickInPanel(selector: string): Promise<boolean> {
	return browser.execute(
		(sel, s) => {
			const el = document.querySelector(sel)?.querySelector<HTMLElement>(s);
			if (!el) return false;
			el.click();
			return true;
		},
		PANEL,
		selector,
	);
}
async function clickLaunchItem(label: string): Promise<boolean> {
	return browser.execute(
		(sel, l) => {
			const item = Array.from(document.querySelectorAll<HTMLButtonElement>(`${sel} .sessions-menu-launch[role="menu"] [role="menuitem"]`)).find((b) => (b.textContent ?? '').trim() === l);
			if (!item) return false;
			item.click();
			return true;
		},
		PANEL,
		label,
	);
}

// --- the IPC of the current page ---------------------------------------------------------------------

const argOf = (c: CapturedIpc | null | undefined, key: string): unknown => (c?.args && typeof c.args === 'object' ? (c.args as Record<string, unknown>)[key] : undefined);
const bodyOf = (c: CapturedIpc | null | undefined): Record<string, unknown> => (c?.body && typeof c.body === 'object' ? (c.body as Record<string, unknown>) : {});
const isAnswered = (c: CapturedIpc) => c.done === true;
async function ipcMark(): Promise<number> {
	return (await readCapturedIpc()).length;
}
async function ipcAfter(mark: number, cmd?: string): Promise<CapturedIpc[]> {
	return (await readCapturedIpc()).slice(mark).filter((c) => cmd === undefined || c.cmd === cmd);
}
async function answered(mark: number, cmd: string, timeout: number): Promise<CapturedIpc | null> {
	const r = await waitFor(() => ipcAfter(mark, cmd), (l) => l.some(isAnswered), timeout);
	return r.value.find(isAnswered) ?? null;
}
const brief = (list: CapturedIpc[]) =>
	list.map((c) => ({ seq: c.seq, cmd: c.cmd, args: c.args, ok: c.ok, body: c.cmd === 'agent_panel_list' ? { ...bodyOf(c), rows: Array.isArray(bodyOf(c).rows) ? (bodyOf(c).rows as { name?: string }[]).map((r) => r.name) : undefined } : c.body }));

async function prepareThePage(capture: string[]): Promise<void> {
	await waitForAppMounted();
	await installGateRecorder();
	await assertIpcInterceptionWorks();
	await setIpcCapture(capture);
}

// --- the Agents window (agents-window) -------------------------------------------------------------------

interface ARow {
	key: string;
	name: string;
	machine: string;
	remote: boolean;
	rootName: string | null;
	place: string;
}
async function agentsRowsHere(): Promise<ARow[]> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		return Array.from(document.querySelectorAll<HTMLElement>('li[data-testid^="agent-row-"]')).map((li) => {
			const machine = li.closest<HTMLElement>('[data-testid="agents-machine"]');
			const root = li.closest<HTMLElement>('[data-testid="agents-root"]');
			return {
				key: (li.getAttribute('data-testid') ?? '').replace(/^agent-row-/, ''),
				name: collapse(li.querySelector('.agent-name')?.textContent),
				machine: machine?.dataset.machine ?? '',
				remote: machine?.dataset.remote === 'true',
				rootName: root ? collapse(root.querySelector('.agents-root-name')?.textContent) : null,
				place: collapse(li.querySelector('.agent-place')?.textContent),
			};
		});
	});
}
/** Show the app's own Agents window (the command Window ▸ Agents runs), asked from main. */
async function agentsToFront(gate: string): Promise<void> {
	const r = await inWindow(MAIN, () => invokeFromPage<null>('agents_show_window'));
	if (!r.ok) environment(gate, 'agents_show_window failed before the press', { error: r.error });
	await waitFor(() => isFocused(AGENTS), (v) => v === true, 5_000, 300);
}
interface Pressed {
	how: string;
	answer: CapturedIpc | null;
}
/** Press a row of the Agents window (webdriver's click on its first button; the page's click when that throws). */
async function pressAgentsRow(gate: string, row: ARow): Promise<Pressed> {
	await agentsToFront(gate);
	return inWindow(AGENTS, async () => {
		const mark = await ipcMark();
		const sel = `[data-testid="agent-row-${row.key}"] > button`;
		let how: string;
		try {
			await browser.$(sel).click();
			how = 'webdriver click';
		} catch (e) {
			const done = await browser.execute((s) => {
				const el = document.querySelector<HTMLElement>(s);
				el?.click();
				return el !== null;
			}, sel);
			how = done ? `page click (webdriver click threw: ${String(e)})` : 'no such row';
		}
		const answer = await answered(mark, 'agents_open_root', 20_000);
		return { how, answer };
	});
}
const actionOf = (c: CapturedIpc | null) => (c?.body as { action?: unknown } | null | undefined)?.action ?? null;

// --- 要件109 ステージ2: a Background row is attached inside the machine's tmux ------------------------------------

/**
 * 要件109 契約4・8 (AC-109-4・6; 要件113 契約2): the name of the tmux session a press on a Background row makes on the
 * machine — the background session's name, cleaned the way of 要件95 契約5 (the gate's names need no cleaning, and no
 * session of that name is on the SSH side before the press: no `-2`).
 */
const attachSessionName = (rowName: string) => rowName;

/**
 * ※ 要件109 契約1・8 (AC-109-1・4・6) in the Sessions panel (要件111 契約2 の 2・契約4・AC-111-3): the Background `rowName` is
 * in the row of the tmux session `session` (ATTACHED_WANT: its kind, its state, the folder, its name not repeated), no
 * `· Background` is in that row, and no agent's row `rowName` is left (not shown twice).
 */
function attachedInSessionRow(v: PanelView, session: string, rowName: string): boolean {
	const want = ATTACHED_WANT[rowName];
	const row = rowOf(v, session, 'tmux');
	return !!want && !!row && row.kind === want.kind && row.status.startsWith(want.status) && row.folder === want.folder && row.agentName === '' && !row.text.includes('· Background') && rowOf(v, rowName, 'agent') === null;
}

/**
 * 要件109 契約8 (AC-109-6, AC-109-4 on the machine) in the current window (variant `panel`): a press on the agent's row
 * `rowName` (a Background outside tmux, id `id`, attached from no pane) makes one tmux session on the SSH side, in the root,
 * whose shell gets `claude attach <id>` typed; `agent_panel_open` answers `tmux` with the host (no claude-attach tab); the
 * tab of that session (the name alone, 要件111 契約11) is in front with a client on it; ※ by the next read the Background
 * is in that session's row of the Sessions panel (attachedInSessionRow). ※ Pressed again — the session's row now (Open,
 * 要件111 契約14) —: that tab comes to the front, nothing is made, no second attach.
 */
async function judgeBackgroundAttach(gate: string, rowName: string, id: string): Promise<void> {
	const name = attachSessionName(rowName);
	const title = sessionTabTitle(name);
	const before = await tabs();
	const serverBefore = serverSessions();
	const mark = await ipcMark();
	const logMark = sshLog().length;
	const attachBefore = attachesOf(id).length;
	must(gate, `the agent’s row ${rowName} (outside tmux) is pressed`, await pressRow(rowName, 'agent'));
	const t = await waitFor(tabs, (l) => frontTab(l)?.title === title, 45_000);
	const open = await answered(mark, 'agent_panel_open', 45_000);
	judge(gate, `agent_panel_open answers tmux ${name} on host ${X.alias} (not attach; the Background’s own name, 要件113 契約2)`, !!open && open.ok && bodyOf(open).action === 'tmux' && bodyOf(open).session === name && bodyOf(open).host === X.alias, { answer: open && brief([open]) });
	judge(gate, 'no name is asked: no text field in the panel after the press (要件111 追補a の 1)', (await readPanel()).textFields === 0);
	const onServer = await waitFor(async () => sessionOn(name), (s) => s !== null, 20_000);
	const added = serverSessions().filter((s) => !serverBefore.some((b) => b.id === s.id));
	judge(gate, `the SSH side gains exactly one session, ${name}`, onServer.ok && added.length === 1 && added[0]!.name === name, { added });
	judge(gate, `its #{session_path} is the root’s path ${X.proj}`, trimSlash(onServer.value?.path ?? '') === X.proj, { session: onServer.value });
	const made = titled(t.value, title);
	const tabId = made[0]?.id ?? null;
	judge(gate, `exactly one tab “${title}” (the name alone) after the press, none before, and it is in front`, t.ok && made.length === 1 && titled(before, title).length === 0, { before, after: t.value });
	judge(gate, `its tooltip is “${remoteTabTooltip(name)}” (the machine’s session tab; 要件111 契約11・19)`, made[0]?.tooltip === remoteTabTooltip(name), { tab: made[0] ?? null });
	const clients = await waitFor(async () => (onServer.value ? clientsOf(onServer.value.id) : []), (c) => c.length >= 1, 30_000);
	judge(gate, `the SSH side’s server has a client on ${name}`, clients.ok, { clients: clients.value });
	const lines = await waitFor(async () => sshLog().slice(logMark), (l) => l.some((x) => x.includes('attach-session')), 15_000);
	judge(gate, `the tab’s login shell ran ssh -t ${X.alias} '<tmux>' -u attach-session -t '<the new session’s id>'`, !!onServer.value && lines.value.filter((x) => isTmuxAttachLine(x, onServer.value!.id)).length === 1, { ssh_log: lines.value, id: onServer.value?.id ?? null });
	judge(gate, 'no claude-attach tab: no claude_attach_open, no `ssh -t … claude attach` line', (await ipcAfter(mark, 'claude_attach_open')).length === 0 && !lines.value.some((l) => isClaudeAttachLine(l, id)), { ssh_log: lines.value });
	const runs = await waitFor(() => attachesOf(id).slice(attachBefore), (l) => l.length >= 1, 30_000);
	await pause(2_000);
	const all = attachesOf(id).slice(attachBefore);
	judge(gate, `the fake claude got “attach ${id}” once, in the root’s folder ${X.proj} (typed into the new session’s shell)`, runs.ok && all.length === 1 && all[0]!.pwd === X.proj, { runs: all });
	fact(gate, 'the side the fake claude ran on (the new session’s environment)', { side: all[0]?.side ?? null });
	// AC-109-4 (契約1) in the Sessions panel: from the next read the Background is in the row of the session its press made.
	// 要件111 で改めた(区分 A・根拠= req-111.md 契約2 の 2・契約4・AC-111-3・判断の記録 ステージ1 の 16)。前(要件109
	// ステージ2・Agents のパネル): the agent's row ${rowName} shows the place `tmux · Background`。後: the tmux session's row.
	const want = ATTACHED_WANT[rowName];
	const tiedItem = `※ by the next read ${rowName} is in the row of the tmux session ${name} (${want?.kind}, “${want?.status}”, the folder “${want?.folder}”, its name not repeated, no “· Background”) and has no agent’s row of its own`;
	const startedAt = Date.now();
	const tiedRow = await waitFor(readPanel, (v) => attachedInSessionRow(v, name, rowName), NEXT_READ_MS + 5_000, 250);
	const seen = { session_row: rowOf(tiedRow.value, name, 'tmux'), agent_row: rowOf(tiedRow.value, rowName, 'agent') };
	if (tiedRow.ok) {
		judge(gate, tiedItem, true, { after_ms: Date.now() - startedAt, ...seen });
	} else {
		const focused = await isFocused(MAIN);
		if (focused !== true) environment(gate, 'the window is not the app’s key window: the 5-second read runs only while it is, so the next read did not come', { focused, frontmost_pid: frontmostPid(), app_pid: pid, ...seen });
		else judge(gate, tiedItem, false, seen);
	}
	await shot(`req108s2-${gate.toLowerCase()}-tmux-attach`).catch(() => undefined);

	if (!tabId) return;
	await anotherTabInFront(gate, tabId);
	const before2 = await tabs();
	const serverBefore2 = serverSessions();
	const mark2 = await ipcMark();
	// ※ 要件111 契約2 の 2・契約14: the Background is in the session's row now, so "the row again" is that row (Open). When the
	// next read did not come (judged above), the agent's row is the one there.
	const againType: 'tmux' | 'agent' = rowOf(await readPanel(), name, 'tmux') !== null ? 'tmux' : 'agent';
	fact(gate, 'the row pressed again', { type: againType, name: againType === 'tmux' ? name : rowName });
	must(gate, `the row of ${againType === 'tmux' ? `the tmux session ${name}` : rowName} is pressed again`, await pressRow(againType === 'tmux' ? name : rowName, againType));
	const front = await waitFor(tabs, (l) => frontTab(l)?.id === tabId, 15_000);
	judge(gate, 'again: the tab made by the first press is in front', front.ok, { front: frontTab(front.value), tab: tabId });
	await pause(3_000);
	const after2 = await tabs();
	judge(gate, 'again: no tab is made', sameTabs(before2, after2) && titled(after2, title).length === 1, { before: before2, after: after2 });
	judge(gate, 'again: no session is made on the SSH side', serverSessions().length === serverBefore2.length, { before: serverBefore2, after: serverSessions() });
	judge(gate, `again: the fake claude got no second “attach ${id}”`, attachesOf(id).length === attachBefore + 1, { runs: attachesOf(id) });
	fact(gate, 'again: the IPC', { ipc: brief(await ipcAfter(mark2)) });
}

// =======================================================================================
describe('要件108 ステージ2 AC-108-11 gate: the Sessions panel of an ssh root’s window, and a remote row of the Agents window', function () {
	this.timeout(900_000);
	let usable = false;
	let g1ok = false;

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_REQ108S2_BASE: base, VELLIS_E2E_SSH_HOME: sshHome, VELLIS_E2E_SSHD_DIR: sshdDir, TMUX_TMPDIR: appTmuxTmp, VELLIS_E2E_SSH_URI: appRootUri })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req108s2)`);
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
		const registered = settings.includes('agents.remoteHosts');
		if (AGENTS_WINDOW !== registered) refuse(`settings.json ${AGENTS_WINDOW ? 'does not register' : 'registers'} the machine; ${VARIANT} needs ${AGENTS_WINDOW ? 'it registered' : 'none'}`, { settings });
		if (X.remote_claude !== `${X.home}/.local/bin/claude`) refuse(`the remote's first claude is ${X.remote_claude}, not the fake`);
		if (!sessionOn(S_AGENT)) refuse('the SSH side’s throwaway server has no g108-agent', { remote: serverSessions() });
		await prepareThePage(CAPTURE);
		pid = appPid();
		// A locked screen: wait for it (2 minutes), then stop (never green).
		const lock = await waitFor(() => screenLocked(), (l) => !l, 120_000, 5_000);
		usable = !lock.value;
		if (lock.value) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked) for 2 minutes; nothing was run');
		fact('setup', 'the app is up with the fixtures', { pid, expect: X, setEnv, settings, remote: serverSessions(), agent_active: agentActive(), windows: await docWindows() });
	});

	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
		await switchTo(MAIN).catch(() => {});
	});

	after(async function () {
		if (!DEVICE) return;
		await restoreGateRecorder().catch(() => undefined);
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails, environments, claude_log: X ? claudeLog() : null, ssh_log: X ? sshLog() : null });
	});

	if (!AGENTS_WINDOW) {
		it('G1: the panel lists the machine’s tmux session and its agents outside tmux under the root only, with their states, without the old one line (契約11・AC-108-8・要件111 契約2・4)', async function () {
			if (!usable) return this.skip();
			const hosts = await invokeFromPage<{ config_hosts: string[]; selected: string[]; warnings: string[] }>('agents_ssh_hosts');
			judge('G1', `the machine ${X.alias} is not registered (agents_ssh_hosts does not select it; settings.json is {})`, hosts.ok && !(hosts.value?.selected ?? []).includes(X.alias), { answer: hosts.value, error: hosts.error, settings: X.settings_text });
			const mark = await ipcMark();
			await ensurePanel('G1');
			const agentsOutside = X.under_root.filter((n) => !TMUX_UNDER_ROOT.includes(n));
			const listed = await waitFor(
				readPanel,
				(v) => TMUX_UNDER_ROOT.every((n) => rowOf(v, n, 'tmux') !== null) && agentsOutside.every((n) => rowOf(v, n, 'agent') !== null) && TMUX_UNDER_ROOT.every((n) => rowOf(v, n, 'tmux')!.status !== ''),
				60_000,
				500,
			);
			const v = listed.value;
			await shot('req108s2-g1-panel').catch(() => undefined);
			fact('G1', 'the panel as read', { view: v });
			judge('G1', `the tmux session rows are exactly ${TMUX_UNDER_ROOT.join(', ')} (the SSH side’s sessions under the root)`, listed.ok && same(rowsOf(v, 'tmux').map((r) => r.name), TMUX_UNDER_ROOT), { rows: v.rows });
			judge('G1', `the agents’ rows are exactly ${agentsOutside.join(', ')} (the agents of ${X.alias} under the root outside tmux; ${S_AGENT} runs in the tmux session ${S_AGENT} and has no row of its own)`, listed.ok && same(rowsOf(v, 'agent').map((r) => r.name), agentsOutside), { rows: v.rows });
			for (const out of X.outside) judge('G1', `${out} (outside the root: ${out === 'g108-outside' ? X.other : 'no cwd'}) is not listed`, !rowNames(v).includes(out));
			judge('G1', `“${AGENTS_PANEL_REMOTE_MESSAGE}” is not shown, nor any other line`, !v.text.includes(AGENTS_PANEL_REMOTE_MESSAGE) && v.lines.length === 0, { lines: v.lines });
			judge('G1', '“+” is enabled', v.plusDisabled === false, { plusDisabled: v.plusDisabled });
			for (const [name, want] of Object.entries(TMUX_WANT)) {
				const row = rowOf(v, name, 'tmux');
				judge('G1', `the session ${name}’s row: the kind ${want.kind}, the state “${want.status}” (of the agent in it), the folder “${want.folder}”, the agent’s name not repeated (the same as the session’s; 要件113 契約5)`, !!row && row.kind === want.kind && row.status.startsWith(want.status) && row.folder === want.folder && row.agentName === '', { row, want });
			}
			for (const [name, want] of Object.entries(AGENT_WANT)) {
				const row = rowOf(v, name, 'agent');
				judge('G1', `${name}: the state “${want.status}”, the kind ${want.kind}, the folder “${want.folder}”, the place “${want.place}”`, !!row && row.status.startsWith(want.status) && row.kind === want.kind && row.folder === want.folder && row.place === want.place, { row, want });
				// ※ 要件109 契約3・8 (AC-109-3・6): a Background row no pane of the machine is attached to carries the mark and its hint
				// (the fixtures attach none before G3); a row that is not Background carries none.
				if (want.outsideTmux) judge('G1', `${name} (Background, attached from no pane) carries the mark “${OUTSIDE_TMUX_MARK}” with its hint`, row?.outsideTmux?.text === OUTSIDE_TMUX_MARK && row.outsideTmux.hint === OUTSIDE_TMUX_HINT, { row });
				else judge('G1', `${name} (not Background) carries no “${OUTSIDE_TMUX_MARK}” mark`, !!row && row.outsideTmux === null, { row });
			}
			// Issue #1022: the row of the worktree outside the root carries the worktree mark; the rows of the repository do not.
			judge('G1', `${S_WT} (cwd ${X.wt}, a worktree outside the root) has the worktree mark`, rowOf(v, S_WT, 'agent')?.worktree === true, { row: rowOf(v, S_WT, 'agent') });
			for (const name of UNDER_ROOT_S2) judge('G1', `${name} (in the repository itself) has no worktree mark`, rowOf(v, name)?.worktree === false, { row: rowOf(v, name) });
			// The panel may have read its machine before `mark` (its first listing can be in flight or done by then): wait for a
			// listing answered after `mark` (the next 5-second read; hiding and showing the panel reads at once if none comes).
			let listNudged = false;
			if (!(await answered(mark, 'agent_panel_list', 15_000))) {
				listNudged = true;
				await togglePanelTwice();
				await answered(mark, 'agent_panel_list', 15_000);
			}
			const lists = (await ipcAfter(mark, 'agent_panel_list')).filter(isAnswered);
			const last = lists.at(-1);
			const answerRows = Array.isArray(bodyOf(last).rows) ? (bodyOf(last).rows as { name?: string }[]).map((r) => r.name ?? '') : [];
			judge('G1', 'agent_panel_list answers the window’s machine: remote, no failure, the rows under the root', !!last && last.ok && bodyOf(last).remote === true && !bodyOf(last).failure && same(answerRows, X.under_root), { agent_panel_list: last && brief([last]), answered_after_mark: lists.length, nudged: listNudged });
			// Issue #1022: the answer names the worktree folder of the listed row in a worktree, and of no other row.
			const answerRowObjs = Array.isArray(bodyOf(last).rows) ? (bodyOf(last).rows as { key?: string; name?: string }[]) : [];
			const wtKey = answerRowObjs.find((r) => r.name === S_WT)?.key ?? null;
			const worktrees = (bodyOf(last).worktrees ?? null) as Record<string, string> | null;
			judge('G1', `agent_panel_list answers worktrees = { <${S_WT}'s key>: “${X.wt_display}” } (only the listed row in a worktree)`, !!wtKey && !!worktrees && JSON.stringify(worktrees) === JSON.stringify({ [wtKey]: X.wt_display }), { worktrees, wt_key: wtKey, keys: answerRowObjs.map((r) => r.key) });

			// 契約14 (= 契約7): the panel reads its machine again on its own, every 5 s while it is shown and the window in front.
			const callsMark = agentsCalls().length;
			await pause(12_000);
			const runs = agentsCalls().slice(callsMark).filter((c) => c.side === 'ssh');
			const focused = await isFocused(MAIN);
			fact('G1', 'the remote `claude agents --json` runs in 12 s with nothing pressed', { runs, focused });
			if (runs.length >= 2) judge('G1', 'the panel read the machine again on its own: at least two remote reads in 12 s (every 5 s)', true, { runs });
			else if (focused !== true) environment('G1', 'the window is not the app’s key window (another application in front?): the 5-second read runs only while it is', { runs, focused, frontmost_pid: frontmostPid(), app_pid: pid });
			else judge('G1', 'the panel read the machine again on its own: at least two remote reads in 12 s (every 5 s)', false, { runs });
			// G2〜G5 need the rows of the stage 2 gate (with or without g108-wt: G8 judges that row's press on its own).
			g1ok = rowOf(v, S_AGENT, 'tmux') !== null && rowOf(v, S_BG, 'agent') !== null && rowOf(v, S_OTHER, 'agent') !== null;
		});

		it('G2: the row of the tmux session the agent runs in opens the machine’s tmux tab; again only brings it to the front (契約12・AC-108-9・要件111 契約2・11・14)', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			const session = sessionOn(S_AGENT);
			if (!session) {
				environment('G2', `the SSH side has no ${S_AGENT}`);
				return;
			}
			// 要件111 契約14: the session's row opens the session only (tmux_open); it does not choose the agent's pane. The
			// window and pane that are active are a fact here (not judged; G6 judges the Agents window's row, which does).
			const activeBefore = resetAgentFocus();
			const before = await tabs();
			const mark = await ipcMark();
			const logMark = sshLog().length;
			must('G2', `the row of the tmux session ${S_AGENT} is pressed`, await pressRow(S_AGENT, 'tmux'));
			const title = sessionTabTitle(S_AGENT);
			const t = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
			const opens = (await waitFor(() => ipcAfter(mark, 'tmux_open'), (l) => l.some(isAnswered), 30_000)).value;
			// 要件111: the session's row opens the session (the page's way: agent_panel_open or not, kept as a fact).
			fact('G2', 'the IPC after the press', { ipc: brief(await ipcAfter(mark)), agent_panel_open: brief(await ipcAfter(mark, 'agent_panel_open')) });
			const made = titled(t.value, title);
			const tabId = made[0]?.id ?? null;
			judge('G2', `exactly one tab “${title}” (the name alone) after the press, none before, and it is in front`, t.ok && made.length === 1 && titled(before, title).length === 0, { before, after: t.value });
			judge('G2', `its tooltip is “${remoteTabTooltip(S_AGENT)}” (the machine’s session tab)`, made[0]?.tooltip === remoteTabTooltip(S_AGENT), { tab: made[0] ?? null });
			judge('G2', `tmux_open asks for ${S_AGENT} on host ${X.alias} and answers`, opens.length >= 1 && opens.every((c) => argOf(c, 'session') === S_AGENT && argOf(c, 'host') === X.alias) && opens[0]!.ok, { tmux_open: brief(opens) });
			judge('G2', 'the window’s root does not change (no set_root)', (await ipcAfter(mark, 'set_root')).length === 0);
			const clients = await waitFor(async () => clientsOf(session.id), (c) => c.length >= 1, 30_000);
			judge('G2', `the SSH side’s server has a client on ${S_AGENT} (attached over the sshd)`, clients.ok, { clients: clients.value });
			// 要件111 で改めた(区分 A・根拠= req-111.md 契約14: tmux のセッションの行を押す= Open(要件95)= tmux_open だけで、
			// エージェントのペインは選ばない)。前: judge「#{window_active} #{pane_active} = 1 1(押す前は 0 0)」。後: fact(記録するだけ)。
			fact('G2', 'the agent’s window and pane after the press (#{window_active} #{pane_active}; a fact: the session’s row does not choose the pane)', { before: activeBefore, after: agentActive() });
			const lines = await waitFor(async () => sshLog().slice(logMark), (l) => l.some((x) => x.includes('attach-session')), 15_000);
			const attach = lines.value.filter((x) => x.includes('attach-session'));
			judge('G2', `the tab’s login shell ran ssh -t ${X.alias} '<tmux>' -u attach-session -t '${session.id}' (the logging wrapper)`, attach.length === 1 && isTmuxAttachLine(attach[0]!, session.id), { ssh_log: lines.value, id: session.id });
			await shot('req108s2-g2-tmux-tab').catch(() => undefined);

			// The same row again, with another tab in front.
			if (!tabId) return;
			await anotherTabInFront('G2', tabId);
			const before2 = await tabs();
			const clientsBefore = clientsOf(session.id);
			const mark2 = await ipcMark();
			const logMark2 = sshLog().length;
			must('G2', `the row of the tmux session ${S_AGENT} is pressed again`, await pressRow(S_AGENT, 'tmux'));
			const front = await waitFor(tabs, (l) => frontTab(l)?.id === tabId, 15_000);
			judge('G2', 'again: the tab made by the first press is in front', front.ok, { front: frontTab(front.value), tab: tabId });
			await pause(3_000);
			const after2 = await tabs();
			judge('G2', 'again: no tab is made', sameTabs(before2, after2) && titled(after2, title).length === 1, { before: before2, after: after2 });
			judge('G2', 'again: no new attach (no ssh line)', !sshLog().slice(logMark2).some((x) => x.includes('attach-session')), { ssh_log: sshLog().slice(logMark2) });
			const clientsAfter = clientsOf(session.id);
			judge('G2', 'again: no new client on the session', clientsAfter.length >= 1 && clientsAfter.length <= clientsBefore.length, { before: clientsBefore, after: clientsAfter });
			fact('G2', 'again: the IPC', { ipc: brief(await ipcAfter(mark2)) });
		});

		it('G3: a Background row attaches inside a new tmux session of the root on the machine (`claude attach <id>` typed there) and opens its tmux tab; again only brings it to the front (要件109 契約8・AC-109-6・AC-108-9)', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			await judgeBackgroundAttach('G3', S_BG, X.bg_id);
		});

		it('G4: a row outside tmux and Background opens nothing and says why in one line (契約12・AC-108-9)', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			const before = await tabs();
			const frontBefore = frontTab(before);
			const mark = await ipcMark();
			const logMark = sshLog().length;
			const runsBefore = claudeLog().length;
			must('G4', `the row of ${S_OTHER} is pressed`, await pressRow(S_OTHER, 'agent'));
			const line = await waitFor(readPanel, (v) => v.clickNotice !== null, 5_000, 100);
			await shot('req108s2-g4-other').catch(() => undefined);
			judge('G4', `the panel shows “${OTHER_NOTICE}”`, line.value.clickNotice === OTHER_NOTICE, { clickNotice: line.value.clickNotice });
			const open = await answered(mark, 'agent_panel_open', 15_000);
			judge('G4', `agent_panel_open answers that line (notice) on host ${X.alias}`, !!open && open.ok && bodyOf(open).action === 'notice' && bodyOf(open).text === OTHER_NOTICE && bodyOf(open).host === X.alias, { answer: open && brief([open]) });
			await pause(3_000);
			const after = await tabs();
			judge('G4', 'no tab is made and the tab in front stays', sameTabs(before, after) && frontTab(after)?.id === frontBefore?.id, { before, after });
			judge('G4', 'nothing ran: no tmux_open, no claude_attach_open, no ssh line, no start of the fake claude', (await ipcAfter(mark, 'tmux_open')).length === 0 && (await ipcAfter(mark, 'claude_attach_open')).length === 0 && sshLog().length === logMark && claudeLog().length === runsBefore, {
				ssh_log: sshLog().slice(logMark),
				claude_log: claudeLog().slice(runsBefore),
			});
		});

		it('G5: “+” ▸ Claude Code makes a session (no name asked) in the root on the machine, attaches it and starts claude there; by the next read its row is Claude Code with the agent in it (契約13・14・AC-108-10・要件111 契約3・7・AC-111-2・6)', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			const before = await tabs();
			const serverBefore = serverSessions();
			const want = defaultSessionName(path.basename(X.proj), serverBefore.map((s) => s.name));
			const startsBefore = startsOf().length;
			const mark = await ipcMark();
			must('G5', '“+” is pressed', await clickInPanel('[data-testid="sessions-new"]'));
			const menu = await waitFor(readPanel, (v) => (v.launchMenu ?? []).length > 0, 10_000);
			const launchMenu = menu.value.launchMenu ?? [];
			judge('G5', `its menu: ${CLAUDE_CODE_LABEL} / ${CODEX_LABEL} / ${TERMINAL_LABEL} (in this order), ${CLAUDE_CODE_LABEL} and ${TERMINAL_LABEL} enabled`, JSON.stringify(launchMenu.map((m) => m.text)) === JSON.stringify([CLAUDE_CODE_LABEL, CODEX_LABEL, TERMINAL_LABEL]) && launchMenu.some((m) => m.text === CLAUDE_CODE_LABEL && m.enabled) && launchMenu.some((m) => m.text === TERMINAL_LABEL && m.enabled), { menu: launchMenu });
			must('G5', `“${CLAUDE_CODE_LABEL}” is pressed`, await clickLaunchItem(CLAUDE_CODE_LABEL));
			const made = await answered(mark, 'tmux_new_session', 60_000);
			const afterChoice = await readPanel();
			judge('G5', 'no name is asked: no text field in the panel after the choice, and the kind menu is closed', afterChoice.textFields === 0 && afterChoice.launchMenu === null, { textFields: afterChoice.textFields, launchMenu: afterChoice.launchMenu });
			const answer = bodyOf(made);
			judge('G5', `tmux_new_session is asked with { name: '', launch: claude } (no folder: the root) and answers the default name “${want}”`, !!made && made.ok && argOf(made, 'name') === '' && argOf(made, 'launch') === 'claude' && argOf(made, 'folder') === undefined && answer.name === want, { ipc: made && brief([made]), want });
			const agentWay = await ipcAfter(mark, 'agent_panel_new_session');
			judge('G5', 'agent_panel_new_session is not asked (the page makes every kind with tmux_new_session)', agentWay.length === 0, { agent_panel_new_session: brief(agentWay) });
			const name = typeof answer.name === 'string' ? answer.name : want;
			const onServer = await waitFor(async () => sessionOn(name), (s) => s !== null, 20_000);
			const added = serverSessions().filter((s) => !serverBefore.some((b) => b.id === s.id));
			judge('G5', `the SSH side gains exactly one session, ${name}, with the id the answer gave`, onServer.ok && added.length === 1 && added[0]!.name === name && answer.id === added[0]!.id, { added, answer_id: answer.id });
			const pathShown = onServer.value ? tmuxOr(['display-message', '-p', '-t', onServer.value.id, '#{session_path}']) : '';
			judge('G5', `its #{session_path} is the root’s path ${X.proj}`, pathShown === X.proj, { session_path: pathShown });
			const title = sessionTabTitle(name);
			const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
			judge('G5', `a tab “${title}” (the name alone) is made and in front, its tooltip “${remoteTabTooltip(name)}”`, tab.ok && titled(before, title).length === 0 && titled(tab.value, title).length === 1 && frontTab(tab.value)?.tooltip === remoteTabTooltip(name), { before, after: tab.value });
			const clients = await waitFor(async () => (onServer.value ? clientsOf(onServer.value.id) : []), (c) => c.length >= 1, 30_000);
			judge('G5', `the SSH side’s server has a client on ${name}`, clients.ok, { clients: clients.value });
			const started = await waitFor(async () => startsOf().slice(startsBefore), (l) => l.length >= 1, 45_000, 250);
			const startedAt = Date.now();
			await pause(2_000);
			const runs = startsOf().slice(startsBefore);
			judge('G5', `the fake claude (${X.which_claude}) is started once, in the root’s folder ${X.proj}, with no argument`, started.ok && runs.length === 1 && runs[0]!.pwd === X.proj && runs[0]!.args === '', { runs });
			await shot('req108s2-g5-new').catch(() => undefined);
			// 契約14・要件111 契約3: the agent (the fake added its row at its start) is in the session's row by the next
			// 5-second read: the row turns Claude Code and names the agent beside the session (its name differs).
			if (!started.ok) return;
			const holds = (v: PanelView) => {
				const r = rowOf(v, name, 'tmux');
				return !!r && r.kind === CLAUDE_CODE_LABEL && r.agentName === S_MADE;
			};
			const row = await waitFor(readPanel, holds, Math.max(0, NEXT_READ_MS - (Date.now() - startedAt)), 100);
			const afterMs = Date.now() - startedAt;
			const r = rowOf(row.value, name, 'tmux');
			if (row.ok) {
				judge('G5', `the session ${name}’s row is ${CLAUDE_CODE_LABEL} with the agent ${S_MADE} beside its name within ${NEXT_READ_MS} ms of claude’s start (the next read)`, afterMs <= NEXT_READ_MS, { after_ms: afterMs, row: r });
				judge('G5', `...${S_MADE} has no row of its own (it is in the session’s row)`, rowOf(row.value, S_MADE, 'agent') === null, { rows: row.value.rows });
			} else {
				const focused = await isFocused(MAIN);
				if (focused !== true) environment('G5', 'the window is not the app’s key window: the 5-second read runs only while it is, so the next read did not come', { after_ms: afterMs, focused, frontmost_pid: frontmostPid(), app_pid: pid });
				else judge('G5', `the session ${name}’s row is ${CLAUDE_CODE_LABEL} with the agent ${S_MADE} beside its name within ${NEXT_READ_MS} ms of claude’s start (the next read)`, false, { after_ms: afterMs, row: r, rows: row.value.rows });
			}
		});

		it('G8: the row of a worktree outside the root attaches inside a new tmux session of the root on the machine (Issue #1022・要件109 契約8)', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			const listed = await waitFor(readPanel, (v) => rowOf(v, S_WT) !== null, 15_000, 250);
			must('G8', `the panel lists ${S_WT} (the worktree outside the root, ${X.wt})`, listed.ok, { rows: listed.value.rows });
			const mark = await ipcMark();
			await judgeBackgroundAttach('G8', S_WT, X.wt_id);
			const v = await readPanel();
			judge('G8', 'no one line in the panel (the row was found)', v.clickNotice === null, { clickNotice: v.clickNotice });
			fact('G8', 'the IPC after the presses', { ipc: brief(await ipcAfter(mark)) });
		});

		it('G7: the sshd stopped: one line instead of the rows, no row left, “+” greyed (契約14・AC-108-5)', async function () {
			if (!usable) return this.skip();
			const v0 = await waitFor(readPanel, (v) => v.present && v.rows.length > 0, 30_000);
			must('G7', 'the panel lists rows before the sshd stops', v0.ok, { view: v0.value });
			if (!fs.existsSync(path.join(X.sshd_dir, '.vellis-e2e-sshd'))) {
				environment('G7', `${X.sshd_dir} is not the disposable sshd`);
				return;
			}
			const mark = await ipcMark();
			const stopped = execFileSync(path.resolve('scripts/e2e-sshd.sh'), ['stop', X.sshd_dir], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
			fact('G7', 'scripts/e2e-sshd.sh stop', { out: stopped });
			const failed = (v: PanelView) => v.lines.length > 0 && v.rows.length === 0;
			let r = await waitFor(readPanel, failed, 30_000, 500);
			let nudged = false;
			if (!r.ok) {
				// The panel reads every 5 s only while the window is in front: hiding and showing it reads at once, without
				// bringing anything to the front.
				nudged = true;
				await togglePanelTwice();
				r = await waitFor(readPanel, failed, 60_000, 500);
			}
			await shot('req108s2-g7-cant-connect').catch(() => undefined);
			// The line shown may come from a listing asked before `mark` (in flight when the sshd stopped): wait for a failing
			// listing answered after `mark` (the next read; hiding and showing the panel reads at once if none comes).
			const failingAnswer = (c: CapturedIpc) => isAnswered(c) && typeof bodyOf(c).failure === 'string' && (bodyOf(c).failure as string).length > 0;
			let listNudged = false;
			if (!(await waitFor(() => ipcAfter(mark, 'agent_panel_list'), (l) => l.some(failingAnswer), 15_000)).ok) {
				listNudged = true;
				await togglePanelTwice();
				await waitFor(() => ipcAfter(mark, 'agent_panel_list'), (l) => l.some(failingAnswer), 15_000);
			}
			const lists = (await ipcAfter(mark, 'agent_panel_list')).filter(isAnswered);
			const failing = lists.filter((c) => typeof bodyOf(c).failure === 'string' && (bodyOf(c).failure as string).length > 0);
			const last = failing.at(-1);
			const reason = last ? String(bodyOf(last).failure) : '';
			// 要件111: the panel reads the machine's tmux sessions too (tmux_list); its failure is the same machine's.
			const tmuxReasons = (await ipcAfter(mark, 'tmux_list'))
				.filter(isAnswered)
				.map((c) => (bodyOf(c).remoteFailure as { reason?: string } | undefined)?.reason)
				.filter((s): s is string => typeof s === 'string' && s.length > 0);
			fact('G7', 'the panel and the listing after the stop', { view: r.value, nudged, list_nudged: listNudged, agent_panel_list: brief(lists.slice(-3)), tmux_failures: tmuxReasons.slice(-3) });
			judge('G7', 'agent_panel_list answers the failure (remote, a reason, no rows)', !!last && bodyOf(last).remote === true && (bodyOf(last).rows as unknown[] | undefined)?.length === 0 && reason.length > 0, { reason });
			judge('G7', 'the panel shows exactly one line, the reason the listings gave (agent_panel_list’s failure, or tmux_list’s remoteFailure)', r.ok && r.value.lines.length === 1 && (failing.some((c) => String(bodyOf(c).failure) === r.value.lines[0]) || tmuxReasons.includes(r.value.lines[0]!)), {
				lines: r.value.lines,
				reason,
				tmux_failures: tmuxReasons.slice(-3),
			});
			judge('G7', 'no row is left (the last rows are not shown: neither a session’s nor an agent’s)', r.value.rows.length === 0, { rows: r.value.rows });
			judge('G7', '“+” is greyed', r.value.plusDisabled === true, { plusDisabled: r.value.plusDisabled });
			judge('G7', `“${AGENTS_PANEL_REMOTE_MESSAGE}” is not shown`, !r.value.text.includes(AGENTS_PANEL_REMOTE_MESSAGE), { text: r.value.text });
		});
	} else {
		const byName: Record<string, ARow> = {};
		let ready = false;
		let win: string | null = null;
		let tmuxTabId: string | null = null;
		let bgTabId: string | null = null;

		it('S0: the Agents window lists the machine’s rows (registered) in the card of the root', async function () {
			if (!usable) return this.skip();
			const shown = await invokeFromPage<null>('agents_show_window');
			fact('S0', 'agents_show_window from the document window (the command Window ▸ Agents runs)', { ok: shown.ok, error: shown.error });
			const found = await waitFor(async () => (await browser.getWindowHandles()).includes(AGENTS), (v) => v, 15_000, 300);
			must('S0', 'the window labelled "agents" exists after agents_show_window', found.ok);
			await switchTo(AGENTS);
			const view = await waitFor(() => browser.execute(() => document.querySelector('[data-testid="agents-window-view"]') !== null), (v) => v, 20_000, 300);
			must('S0', 'the Agents window shows its view', view.ok);
			await installGateRecorder();
			await setIpcCapture(['agents_open_root']);
			const names = [S_AGENT, S_BG, S_OTHER];
			const r = await waitFor(agentsRowsHere, (l) => names.every((n) => l.some((x) => x.name === n && x.remote)), 120_000, 500);
			fact('S0', 'the rows', { rows: r.value });
			must('S0', `within 120 s the Agents window lists ${names.join(', ')} on a remote machine`, r.ok, { rows: r.value });
			for (const n of names) byName[n] = r.value.find((x) => x.name === n && x.remote)!;
			ready = judge('S0', `each is on the machine ${X.alias}, in the card proj108`, names.every((n) => byName[n]!.machine === X.alias && byName[n]!.rootName === 'proj108'), { rows: names.map((n) => byName[n]) });
			// Issue #1022: the worktree outside the root is in the card of the root too (its row's root is the root).
			const wtRow = await waitFor(agentsRowsHere, (l) => l.some((x) => x.name === S_WT && x.remote), 30_000, 500);
			const wt = wtRow.value.find((x) => x.name === S_WT && x.remote);
			if (wt) byName[S_WT] = wt;
			judge('S0', `${S_WT} (cwd ${X.wt}) is on the machine ${X.alias}, in the card proj108`, !!wt && wt.machine === X.alias && wt.rootName === 'proj108', { row: wt ?? null });
			await shot('req108s2-s0-agents').catch(() => undefined);
			await switchTo(MAIN);
		});

		it('G6: a remote row of the Agents window opens / brings forward the ssh root’s window and shows its tmux tab there (契約12b・AC-108-12・要件109 契約8)', async function () {
			if (!usable) return this.skip();
			if (!ready) throw new Error('S0 did not list the rows');
			const session = sessionOn(S_AGENT);
			if (!session) {
				environment('G6', `the SSH side has no ${S_AGENT}`);
				return;
			}
			const tmuxTitle = sessionTabTitle(S_AGENT);
			// 要件109 契約8: a Background row is attached inside a new tmux session of the root on the machine (its tab: the
			// session's name alone, 要件111 契約11).
			const bgSession = attachSessionName(S_BG);
			const bgTitle = sessionTabTitle(bgSession);

			// a) g108-agent: the root has no window — one is opened and the tmux tab is there.
			const activeBefore = resetAgentFocus();
			const docsBefore = await docWindows();
			const logMark = sshLog().length;
			const pa = await pressAgentsRow('G6', byName[S_AGENT]!);
			judge('G6', `a) ${S_AGENT}: agents_open_root answers opened (no window of ${X.proj_uri})`, actionOf(pa.answer) === 'opened', { how: pa.how, answer: pa.answer && pa.answer.body });
			const added = await waitFor(docWindows, (l) => l.some((h) => !docsBefore.includes(h)), 30_000, 300);
			win = added.value.find((h) => !docsBefore.includes(h)) ?? null;
			must('G6', 'a) a new document window appeared', win !== null, { before: docsBefore, after: added.value });
			const entry = (await listWindows()).find((w) => w.label === win);
			judge('G6', `a) it is opened on ${X.proj_uri} (the row’s root)`, !!entry && trimSlash(entry.root ?? '') === X.proj_uri, { entry });
			await judgeFront('G6', 'a) the new window', win!);
			const ta = await inWindow(win!, () => waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.title === tmuxTitle, 45_000, 300));
			tmuxTabId = titled(ta.value, tmuxTitle)[0]?.id ?? null;
			judge('G6', `a) in that window exactly one tab “${tmuxTitle}” is in front`, ta.ok && titled(ta.value, tmuxTitle).length === 1, { tabs: ta.value });
			const clients = await waitFor(async () => clientsOf(session.id), (c) => c.length >= 1, 30_000);
			judge('G6', `a) the SSH side’s server has a client on ${S_AGENT}`, clients.ok, { clients: clients.value });
			const act = await waitFor(async () => agentActive(), (v) => v === '1 1', 10_000);
			judge('G6', 'a) the agent’s window and pane are the active ones (1 1; 0 0 before)', act.ok && activeBefore === '0 0', { before: activeBefore, after: act.value });
			const attachLines = sshLog().slice(logMark).filter((x) => x.includes('attach-session'));
			judge('G6', `a) the tab ran ssh -t ${X.alias} '<tmux>' -u attach-session -t '${session.id}'`, attachLines.length === 1 && isTmuxAttachLine(attachLines[0]!, session.id), { ssh_log: sshLog().slice(logMark) });
			await inWindow(win!, () => shot('req108s2-g6-a-tmux')).catch(() => undefined);

			// b) g108-bg: the window is there — it comes forward, and the row is attached inside a new tmux session of the root on
			// the machine whose tmux tab is made there (要件109 契約8; before it, a claude-attach tab).
			const docsB = await docWindows();
			const attachBefore = attachesOf(X.bg_id).length;
			const serverBeforeB = serverSessions();
			const logMarkB = sshLog().length;
			const pb = await pressAgentsRow('G6', byName[S_BG]!);
			judge('G6', `b) ${S_BG}: agents_open_root answers focused (the window of ${X.proj_uri} is open)`, actionOf(pb.answer) === 'focused', { how: pb.how, answer: pb.answer && pb.answer.body });
			await judgeFront('G6', 'b) the window of the root', win!);
			const tb = await inWindow(win!, () => waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.title === bgTitle, 45_000, 300));
			bgTabId = titled(tb.value, bgTitle)[0]?.id ?? null;
			judge('G6', `b) in that window exactly one tab “${bgTitle}” is in front`, tb.ok && titled(tb.value, bgTitle).length === 1, { tabs: tb.value });
			const madeB = await waitFor(async () => sessionOn(bgSession), (s) => s !== null, 20_000);
			const addedB = serverSessions().filter((s) => !serverBeforeB.some((x) => x.id === s.id));
			judge('G6', `b) the SSH side gains exactly one session, ${bgSession}, in the root ${X.proj}`, madeB.ok && addedB.length === 1 && addedB[0]!.name === bgSession && trimSlash(madeB.value?.path ?? '') === X.proj, { added: addedB });
			const runs = await waitFor(() => attachesOf(X.bg_id).slice(attachBefore), (l) => l.length >= 1, 30_000);
			await pause(2_000);
			const all = attachesOf(X.bg_id).slice(attachBefore);
			judge('G6', `b) the fake claude got “attach ${X.bg_id}” once, in the root’s folder (typed into the new session’s shell)`, runs.ok && all.length === 1 && all[0]!.pwd === X.proj, { runs: all });
			const linesB = sshLog().slice(logMarkB);
			judge('G6', `b) the tab ran ssh -t ${X.alias} '<tmux>' -u attach-session on the new session, and no claude-attach (${claudeAttachWant(X.bg_id)})`, !!madeB.value && linesB.filter((l) => isTmuxAttachLine(l, madeB.value!.id)).length === 1 && !linesB.some((l) => isClaudeAttachLine(l, X.bg_id)), { ssh_log: linesB });
			judge('G6', 'b) no document window was added', same(await docWindows(), docsB), { before: docsB, after: await docWindows() });
			await inWindow(win!, () => shot('req108s2-g6-b-tmux-attach')).catch(() => undefined);

			// c) g108-agent again: the tmux tab comes to the front; none is added, no new client, no new attach.
			const tabsC = await inWindow(win!, () => tabs());
			const clientsC = clientsOf(session.id);
			const logMarkC = sshLog().length;
			const pc = await pressAgentsRow('G6', byName[S_AGENT]!);
			judge('G6', `c) ${S_AGENT} again: agents_open_root answers focused`, actionOf(pc.answer) === 'focused', { answer: pc.answer && pc.answer.body });
			const tc = await inWindow(win!, () => waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.id === tmuxTabId, 20_000, 300));
			judge('G6', `c) the tab “${tmuxTitle}” made by a) is in front again`, tc.ok && tmuxTabId !== null, { front: frontTab(tc.value), tab: tmuxTabId });
			await pause(3_000);
			const tabsC2 = await inWindow(win!, () => tabs());
			judge('G6', 'c) no tab is added in that window', sameTabs(tabsC, tabsC2) && titled(tabsC2, tmuxTitle).length === 1, { before: tabsC, after: tabsC2 });
			judge('G6', 'c) no new attach (ssh line) and no new client', !sshLog().slice(logMarkC).some((x) => x.includes('attach-session')) && clientsOf(session.id).length <= clientsC.length, { ssh_log: sshLog().slice(logMarkC), before: clientsC, after: clientsOf(session.id) });
			judge('G6', 'c) no document window was added', same(await docWindows(), docsB));

			// d) g108-bg again: the tmux tab made by b) comes to the front; none is added, no session is made, no second attach.
			const tabsD = await inWindow(win!, () => tabs());
			const serverD = serverSessions();
			const pd = await pressAgentsRow('G6', byName[S_BG]!);
			judge('G6', `d) ${S_BG} again: agents_open_root answers focused`, actionOf(pd.answer) === 'focused', { answer: pd.answer && pd.answer.body });
			const td = await inWindow(win!, () => waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.id === bgTabId, 20_000, 300));
			judge('G6', `d) the tab “${bgTitle}” made by b) is in front again`, td.ok && bgTabId !== null, { front: frontTab(td.value), tab: bgTabId });
			await pause(3_000);
			const tabsD2 = await inWindow(win!, () => tabs());
			judge('G6', 'd) no tab is added in that window', sameTabs(tabsD, tabsD2) && titled(tabsD2, bgTitle).length === 1, { before: tabsD, after: tabsD2 });
			judge('G6', 'd) no session is made on the SSH side', serverSessions().length === serverD.length, { before: serverD, after: serverSessions() });
			judge('G6', `d) the fake claude got no second “attach ${X.bg_id}”`, attachesOf(X.bg_id).length === attachBefore + 1, { runs: attachesOf(X.bg_id) });

			// e) g108-other: the window comes forward and its Sessions panel says why in one line; no tab.
			const tabsE = await inWindow(win!, () => tabs());
			const pe = await pressAgentsRow('G6', byName[S_OTHER]!);
			judge('G6', `e) ${S_OTHER}: agents_open_root answers focused`, actionOf(pe.answer) === 'focused', { answer: pe.answer && pe.answer.body });
			const le = await inWindow(win!, () => waitFor(() => safe(readPanel, null as PanelView | null), (v) => v?.clickNotice != null, 10_000, 150));
			judge('G6', `e) that window’s Sessions panel shows “${OTHER_NOTICE}”`, le.value?.clickNotice === OTHER_NOTICE, { clickNotice: le.value?.clickNotice ?? null });
			await pause(2_000);
			const tabsE2 = await inWindow(win!, () => tabs());
			judge('G6', 'e) no tab is added in that window', sameTabs(tabsE, tabsE2), { before: tabsE, after: tabsE2 });
			judge('G6', 'e) no document window was added', same(await docWindows(), docsB));
			await inWindow(win!, () => shot('req108s2-g6-e-other')).catch(() => undefined);

			// f) Issue #1022: g108-wt (cwd: the worktree outside the root; root: the root) — the window of the root comes forward
			// and the row is attached inside a new tmux session of the root there (the window's Sessions panel finds the row in
			// its range; 要件109 契約8 — before it, a claude-attach tab).
			const wtRow = byName[S_WT];
			if (!judge('G6', `f) ${S_WT} is a row of the Agents window (S0)`, !!wtRow)) return;
			const wtSession = attachSessionName(S_WT);
			const wtTitle = sessionTabTitle(wtSession);
			const tabsF = await inWindow(win!, () => tabs());
			const attachF = attachesOf(X.wt_id).length;
			const serverF = serverSessions();
			const logMarkF = sshLog().length;
			const pf = await pressAgentsRow('G6', wtRow!);
			judge('G6', `f) ${S_WT}: agents_open_root answers focused (the window of its root ${X.proj_uri})`, actionOf(pf.answer) === 'focused', { how: pf.how, answer: pf.answer && pf.answer.body });
			await judgeFront('G6', 'f) the window of the root', win!);
			const tf = await inWindow(win!, () => waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.title === wtTitle, 45_000, 300));
			judge('G6', `f) in that window exactly one tab “${wtTitle}” is in front (none before)`, tf.ok && titled(tf.value, wtTitle).length === 1 && titled(tabsF, wtTitle).length === 0, { before: tabsF, after: tf.value });
			const madeF = await waitFor(async () => sessionOn(wtSession), (s) => s !== null, 20_000);
			const addedF = serverSessions().filter((s) => !serverF.some((x) => x.id === s.id));
			judge('G6', `f) the SSH side gains exactly one session, ${wtSession}, in the root ${X.proj}`, madeF.ok && addedF.length === 1 && addedF[0]!.name === wtSession && trimSlash(madeF.value?.path ?? '') === X.proj, { added: addedF });
			const runsF = await waitFor(() => attachesOf(X.wt_id).slice(attachF), (l) => l.length >= 1, 30_000);
			await pause(2_000);
			const allF = attachesOf(X.wt_id).slice(attachF);
			judge('G6', `f) the fake claude got “attach ${X.wt_id}” once, in the root’s folder`, runsF.ok && allF.length === 1 && allF[0]!.pwd === X.proj, { runs: allF });
			const linesF = sshLog().slice(logMarkF);
			judge('G6', `f) the tab ran ssh -t ${X.alias} '<tmux>' -u attach-session on the new session, and no claude-attach`, !!madeF.value && linesF.filter((l) => isTmuxAttachLine(l, madeF.value!.id)).length === 1 && !linesF.some((l) => isClaudeAttachLine(l, X.wt_id)), { ssh_log: linesF });
			const lf = await inWindow(win!, () => safe(readPanel, null as PanelView | null));
			// (e)'s line may still be on its 4 seconds; any other line means the row was not found there.
			judge('G6', 'f) no new one line in that window’s Sessions panel (the row was found there)', lf?.clickNotice == null || lf.clickNotice === OTHER_NOTICE, { clickNotice: lf?.clickNotice ?? null });
			judge('G6', 'f) no document window was added', same(await docWindows(), docsB));
			await inWindow(win!, () => shot('req108s2-g6-f-worktree')).catch(() => undefined);
		});
	}

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 && environments.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed, ${environments.length} environment stop(s)`, { fails, environments });
		if (fails.length > 0 || environments.length > 0) throw new Error(`req108s2 gate (${VARIANT}): ${fails.length} judgement(s) failed, ${environments.length} environment stop(s):\n${[...fails, ...environments].join('\n')}`);
	});
});
