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
 * the AGENTS panel of a window whose root is on an SSH machine, and a remote row of the Agents window, on a real device,
 * driven against the live webviews of a webdriver build (`scripts/gate-device/run-gate-spec.sh req108s2 panel|agents-window`).
 * The machine is the disposable sshd on 127.0.0.1 (scripts/e2e-sshd.sh, alias `vellis-e2e`); the app runs in that sshd's
 * fake home. No operator and no real input: rows and buttons are clicked in the page (`element.click()`, events), the Agents
 * window's rows by webdriver; axtool only reads which application is in front (never presses).
 *
 * Fixtures (scripts/gate-device/req108s2-fixtures.sh; the values are in `<base>/expect.json`): the SSH side's fake `claude`
 * (`$HOME/.local/bin/claude`, the first claude on the remote's login-shell PATH — checked over ssh before the app starts)
 * lists over ssh, and only over ssh (This Mac gets []):
 *   g108-agent    pid = a `sleep` under the agent's pane (window 1 `agent`, pane 1) of the SSH side's tmux session g108-agent;
 *                 cwd <root>/src, busy                                   → ● Working · tmux: g108-agent · src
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
 *  - G1 (契約11・AC-108-8・Issue #1022) the panel lists exactly g108-agent, g108-bg, g108-other and g108-wt (not
 *       g108-outside, not g108-nocwd), each with its state, place and folder; g108-wt (the worktree outside the root) with
 *       the folder `proj108-wt` and the worktree mark, the others without the mark; no `Agents are not available for remote
 *       folders.`, no line, "+" enabled; `agent_panel_list` answers remote, no failure, and `worktrees` = { <g108-wt's key>:
 *       `~/w/proj108-wt` } (only the listed row in a worktree); the machine is not registered (agents_ssh_hosts). The panel reads the
 *       machine again on its own (契約14 = 契約7: every 5 s while shown and the window is in front): at least two remote
 *       `claude agents --json` runs within 12 s
 *  - G2 (契約12・AC-108-9 tmux) a press on g108-agent: `agent_panel_open` answers tmux g108-agent with host vellis-e2e, one
 *       tab `tmux: g108-agent` in front, `tmux_open` asks for it on vellis-e2e, the SSH side's server has a client on that
 *       session (attached through `ssh -t vellis-e2e '<tmux>' -u attach-session -t '<ID>'`, the logging wrapper), the agent's
 *       window and pane are the active ones (`1 1`); pressed again with another tab in front: that tab comes to the front,
 *       no tab is added, no new attach, no new client
 *  - G3 (契約12 (j)・AC-108-9 Background) a press on g108-bg: `agent_panel_open` answers attach bg108a with host vellis-e2e,
 *       one tab `claude: g108-bg` in front, `claude_attach_open` asked with bg108a and answered, the fake got `attach bg108a`
 *       once over ssh, the wrapper logged `-t vellis-e2e PATH='<the read's PATH>' '<the remote claude>' attach 'bg108a'`
 *       (the read's PATH holds <base>/nodebin), and the fake got that PATH (it starts only with it: its interpreter
 *       `vl108-node` is found on PATH, as an npm claude's node — /code-review 2 回目の指摘1); pressed again: no tab is
 *       added, that tab in front, no second attach
 *  - G4 (契約12・AC-108-9 other) a press on g108-other: `Running in Other — it can't be shown here.` in the panel, no tab
 *       added, no attach, no ssh
 *  - G5 (契約13・AC-108-10・契約14) "+" ▸ Claude Code, the name g108-new, Enter: `agent_panel_new_session` asked with
 *       { kind: claude, name: g108-new } answers that name and host vellis-e2e; the SSH side gains exactly that session, its
 *       #{session_path} is the root; a tab `tmux: g108-new` is in front with a client on it; the fake claude is started once
 *       in the root with no argument; its row g108-made (place `tmux: g108-new`) is in the panel within 10 s of that start
 *       (the next 5-second read)
 *  - G8 (Issue #1022・契約12 (j)) a press on g108-wt (the worktree outside the root): `agent_panel_open` answers attach
 *       bg108wt with host vellis-e2e, one tab `claude: g108-wt` in front, `claude_attach_open` asked with bg108wt, the fake
 *       got `attach bg108wt` once over ssh with the read's PATH (the wrapper's `PATH='…' '<claude>' attach 'bg108wt'`)
 *  - G7 (契約14 = 契約8・AC-108-5) the sshd is stopped: the panel shows exactly one line — the failure `agent_panel_list`
 *       answered — instead of the rows, no row is left, "+" is greyed
 * Variant `agents-window` (agents.remoteHosts = [vellis-e2e]; the first window's root is ssh://vellis-e2e<home>/w/elsewhere,
 * so the rows' root ssh://vellis-e2e<home>/w/proj108 has no window yet):
 *  - S0 the Agents window (agents_show_window, the command Window ▸ Agents runs) lists g108-agent, g108-bg, g108-other on
 *       the machine vellis-e2e in the card proj108; g108-wt (the worktree outside the root) is in that card too (Issue #1022)
 *  - G6 (契約12b・AC-108-12) a) g108-agent: agents_open_root answers `opened`, exactly one document window is added on
 *       ssh://vellis-e2e<root>, in front; there a `tmux: g108-agent` tab is in front, a client on that session on the SSH
 *       side, the agent's window and pane active, the ssh -t attach. b) g108-bg: `focused`, no window added, that window in
 *       front with a `claude: g108-bg` tab in front, the fake got `attach bg108a` once over ssh with the read's PATH (the
 *       wrapper's line `PATH='…' '<claude>' attach 'bg108a'`, the fake's PATH holds <base>/nodebin). c) g108-agent again and
 *       d) g108-bg again: `focused`, the tab comes to the front, none is added, no new client / attach. e) g108-other:
 *       `focused`, the one line `Running in Other — it can't be shown here.` in that window's Agents panel, no tab.
 *       f) g108-wt (Issue #1022: its cwd is the worktree outside the root, its root the root): `focused` (the remote row
 *       never picks a worktree's window), that window in front with a `claude: g108-wt` tab in front, the fake got
 *       `attach bg108wt` once over ssh with the read's PATH, no window added, no one line in that window's panel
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
const S_NEW = 'g108-new';
/** Issue #1022: the background session in the worktree outside the root. */
const S_WT = 'g108-wt';
/** The rows under the root the later gates need (G1 lets G2〜G5 run when these are listed, with or without g108-wt). */
const UNDER_ROOT_S2 = [S_AGENT, S_BG, S_OTHER];
const MAIN = 'main';
const AGENTS = 'agents';

// The words and events of the product.
/** Rust agent_panel::cannot_show_message("Other") (the dash is U+2014). */
const OTHER_NOTICE = "Running in Other — it can't be shown here.";
/** $lib/agents/agent-panel AGENTS_PANEL_REMOTE_MESSAGE: must no longer show in an ssh root's window. */
const AGENTS_PANEL_REMOTE_MESSAGE = 'Agents are not available for remote folders.';
const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';
const MENU_NEW_TAB_EVENT = 'menu_new_tab';
const CLAUDE_CODE_LABEL = 'Claude Code';
const CODEX_LABEL = 'Codex';
/** $lib/layout/tab-content tmuxTabTitle / claudeAttachTabTitle. */
const tmuxTabTitle = (session: string) => `tmux: ${session}`;
const claudeTabTitle = (name: string) => `claude: ${name}`;
/** 契約14 (= 契約7): the panel of an ssh root reads its machine every 5 s; a new row is there by the next read. */
const NEXT_READ_MS = 10_000;
const CAPTURE = ['agent_panel_list', 'agent_panel_open', 'agent_panel_new_session', 'tmux_open', 'claude_attach_open', 'set_root'];

/** What each row under the root shows (req-102 契約6's cells; the expected values, not read from the implementation). */
const WANT: Record<string, { status: string; place: string; folder: string; kind: string }> = {
	[S_AGENT]: { status: '● Working', place: tmuxTabTitle(S_AGENT), folder: 'src', kind: 'Claude Code' },
	[S_BG]: { status: '◆ Needs permission', place: 'Background', folder: '.', kind: 'Claude Code' },
	[S_OTHER]: { status: '○ Idle', place: 'Other', folder: 'docs', kind: 'Claude Code' },
	/** Issue #1022: the worktree's folder name (要件106 契約2 の 2) and the worktree mark. */
	[S_WT]: { status: '○ Idle', place: 'Background', folder: 'proj108-wt', kind: 'Claude Code' },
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
/** The PATH lines the fake wrote on `attach <id>` (`<id>\t<PATH>`). */
const attachPathsOf = (id: string) =>
	linesOf(X.attach_paths)
		.map((l) => {
			const tab = l.indexOf('\t');
			return tab < 0 ? { id: l, path: '' } : { id: l.slice(0, tab), path: l.slice(tab + 1) };
		})
		.filter((r) => r.id === id);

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
	name: string;
	status: string;
	kind: string;
	folder: string;
	place: string;
	/** The worktree mark (`agents-worktree-<key>`, 要件106 契約2) is in the row. */
	worktree: boolean;
}
interface PanelView {
	present: boolean;
	rows: PanelRow[];
	/** Every `.agents-line` of the panel (the launch notice, the failure, the one line of a press). */
	lines: string[];
	notice: string | null;
	clickNotice: string | null;
	empty: string | null;
	plusDisabled: boolean | null;
	launchMenu: { text: string; enabled: boolean }[] | null;
	nameInput: string | null;
	launchLabel: string | null;
	nameError: string | null;
	text: string;
}
async function readPanel(): Promise<PanelView> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const section = document.querySelector('[data-testid="panel-agents"]');
		const panel = section?.querySelector('.agents-panel') ?? null;
		const text = (sel: string) => {
			const el = panel?.querySelector(sel);
			return el ? collapse(el.textContent) : null;
		};
		const rows = panel
			? Array.from(panel.querySelectorAll<HTMLElement>('button.agents-row[data-testid^="agents-row-"]')).map((b) => ({
					key: (b.getAttribute('data-testid') ?? '').replace(/^agents-row-/, ''),
					name: collapse(b.querySelector('.agents-row-name')?.textContent),
					status: collapse(b.querySelector('[data-testid^="agents-status-"]')?.textContent),
					kind: collapse(b.querySelector('.agents-row-kind')?.textContent),
					folder: collapse(b.querySelector('.agents-row-folder')?.textContent),
					place: collapse(b.querySelector('.agents-row-place')?.textContent),
					worktree: b.querySelector('[data-testid^="agents-worktree-"]') !== null,
				}))
			: [];
		const menu = panel?.querySelector('.agents-menu-launch');
		const input = panel?.querySelector<HTMLInputElement>('[data-testid="agents-name-input"]') ?? null;
		const plus = panel?.querySelector<HTMLButtonElement>('[data-testid="agents-new"]') ?? null;
		return {
			present: panel !== null,
			rows,
			lines: panel ? Array.from(panel.querySelectorAll('.agents-line')).map((e) => collapse(e.textContent)) : [],
			notice: text('[data-testid="agents-notice"]'),
			clickNotice: text('[data-testid="agents-click-notice"]'),
			empty: text('[data-testid="agents-empty"]'),
			plusDisabled: plus ? plus.disabled : null,
			launchMenu: menu ? Array.from(menu.querySelectorAll<HTMLButtonElement>('.agents-menu-item')).map((b) => ({ text: collapse(b.textContent), enabled: !b.disabled })) : null,
			nameInput: input ? input.value : null,
			launchLabel: text('.agents-name-launch'),
			nameError: text('[data-testid="agents-name-error"]'),
			text: collapse(section?.textContent),
		};
	});
}
const rowNames = (v: PanelView) => v.rows.map((r) => r.name);
const rowOf = (v: PanelView, name: string) => v.rows.find((r) => r.name === name) ?? null;

/** The Agents panel is shown in the current window (View ▸ Panels ▸ Agents's event when it is not). */
async function ensurePanel(gate: string): Promise<PanelView> {
	let v = await readPanel();
	if (!v.present) {
		await emitEvent(MENU_TOGGLE_PANEL_EVENT, 'agents');
		v = (await waitFor(readPanel, (x) => x.present, 10_000)).value;
	}
	must(gate, 'the AGENTS panel is shown in the window', v.present);
	return v;
}
/** Hide and show the panel again (the panel reads its machine at once when it is shown again). */
async function togglePanelTwice(): Promise<void> {
	await emitEvent(MENU_TOGGLE_PANEL_EVENT, 'agents');
	await waitFor(readPanel, (x) => !x.present, 5_000);
	await emitEvent(MENU_TOGGLE_PANEL_EVENT, 'agents');
	await waitFor(readPanel, (x) => x.present, 5_000);
}
/** Press the panel's row named `name` (a click in the page). */
async function pressRow(name: string): Promise<boolean> {
	return browser.execute((n) => {
		const row = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="panel-agents"] button.agents-row')).find((b) => (b.querySelector('.agents-row-name')?.textContent ?? '').trim() === n);
		if (!row) return false;
		row.click();
		return true;
	}, name);
}
async function clickInPanel(selector: string): Promise<boolean> {
	return browser.execute((s) => {
		const el = document.querySelector('[data-testid="panel-agents"] .agents-panel')?.querySelector<HTMLElement>(s);
		if (!el) return false;
		el.click();
		return true;
	}, selector);
}
async function clickLaunchItem(label: string): Promise<boolean> {
	return browser.execute((l) => {
		const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid="panel-agents"] .agents-menu-launch .agents-menu-item')).find((b) => (b.textContent ?? '').trim() === l);
		if (!item) return false;
		item.click();
		return true;
	}, label);
}
/** Type `value` into the name field (an `input` event) and send Enter (a `keydown` event). */
async function nameFieldEnter(value: string): Promise<boolean> {
	return browser.execute((v) => {
		const input = document.querySelector<HTMLInputElement>('[data-testid="panel-agents"] [data-testid="agents-name-input"]');
		if (!input) return false;
		input.value = v;
		input.dispatchEvent(new Event('input', { bubbles: true }));
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		return true;
	}, value);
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

// =======================================================================================
describe('要件108 ステージ2 AC-108-11 gate: the Agents panel of an ssh root’s window, and a remote row of the Agents window', function () {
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
		it('G1: the panel lists the machine’s agents under the root only, with their states, without the old one line (契約11・AC-108-8)', async function () {
			if (!usable) return this.skip();
			const hosts = await invokeFromPage<{ config_hosts: string[]; selected: string[]; warnings: string[] }>('agents_ssh_hosts');
			judge('G1', `the machine ${X.alias} is not registered (agents_ssh_hosts does not select it; settings.json is {})`, hosts.ok && !(hosts.value?.selected ?? []).includes(X.alias), { answer: hosts.value, error: hosts.error, settings: X.settings_text });
			const mark = await ipcMark();
			await ensurePanel('G1');
			const listed = await waitFor(readPanel, (v) => X.under_root.every((n) => rowNames(v).includes(n)), 60_000, 500);
			const v = listed.value;
			await shot('req108s2-g1-panel').catch(() => undefined);
			fact('G1', 'the panel as read', { view: v });
			judge('G1', `the rows are exactly ${X.under_root.join(', ')} (the agents of ${X.alias} under the root)`, listed.ok && same(rowNames(v), X.under_root), { rows: v.rows });
			for (const out of X.outside) judge('G1', `${out} (outside the root: ${out === 'g108-outside' ? X.other : 'no cwd'}) is not listed`, !rowNames(v).includes(out));
			judge('G1', `“${AGENTS_PANEL_REMOTE_MESSAGE}” is not shown, nor any other line`, !v.text.includes(AGENTS_PANEL_REMOTE_MESSAGE) && v.lines.length === 0, { lines: v.lines });
			judge('G1', '“+” is enabled', v.plusDisabled === false, { plusDisabled: v.plusDisabled });
			for (const [name, want] of Object.entries(WANT)) {
				const row = rowOf(v, name);
				judge('G1', `${name}: the state “${want.status}”, the kind ${want.kind}, the folder “${want.folder}”, the place “${want.place}”`, !!row && row.status.startsWith(want.status) && row.kind === want.kind && row.folder === want.folder && row.place === want.place, { row, want });
			}
			// Issue #1022: the row of the worktree outside the root carries the worktree mark; the rows of the repository do not.
			judge('G1', `${S_WT} (cwd ${X.wt}, a worktree outside the root) has the worktree mark`, rowOf(v, S_WT)?.worktree === true, { row: rowOf(v, S_WT) });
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
			g1ok = UNDER_ROOT_S2.every((n) => rowNames(v).includes(n));
		});

		it('G2: a tmux row opens the machine’s tmux tab on the agent’s window and pane; again only brings it to the front (契約12・AC-108-9)', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			const session = sessionOn(S_AGENT);
			if (!session) {
				environment('G2', `the SSH side has no ${S_AGENT}`);
				return;
			}
			const activeBefore = resetAgentFocus();
			if (activeBefore !== '0 0') environment('G2', 'the agent’s pane could not be made inactive before the press', { active: activeBefore });
			const before = await tabs();
			const mark = await ipcMark();
			const logMark = sshLog().length;
			must('G2', `the row of ${S_AGENT} is pressed`, await pressRow(S_AGENT));
			const title = tmuxTabTitle(S_AGENT);
			const t = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
			const open = await answered(mark, 'agent_panel_open', 30_000);
			const opens = (await waitFor(() => ipcAfter(mark, 'tmux_open'), (l) => l.some(isAnswered), 30_000)).value;
			fact('G2', 'the IPC after the press', { ipc: brief(await ipcAfter(mark)) });
			judge('G2', `agent_panel_open answers tmux ${S_AGENT} on host ${X.alias}`, !!open && open.ok && bodyOf(open).action === 'tmux' && bodyOf(open).session === S_AGENT && bodyOf(open).host === X.alias, { answer: open && brief([open]) });
			const made = titled(t.value, title);
			const tabId = made[0]?.id ?? null;
			judge('G2', `exactly one tab “${title}” after the press, none before, and it is in front`, t.ok && made.length === 1 && titled(before, title).length === 0, { before, after: t.value });
			judge('G2', `tmux_open asks for ${S_AGENT} on host ${X.alias} and answers`, opens.length >= 1 && opens.every((c) => argOf(c, 'session') === S_AGENT && argOf(c, 'host') === X.alias) && opens[0]!.ok, { tmux_open: brief(opens) });
			judge('G2', 'the window’s root does not change (no set_root)', (await ipcAfter(mark, 'set_root')).length === 0);
			const clients = await waitFor(async () => clientsOf(session.id), (c) => c.length >= 1, 30_000);
			judge('G2', `the SSH side’s server has a client on ${S_AGENT} (attached over the sshd)`, clients.ok, { clients: clients.value });
			const act = await waitFor(async () => agentActive(), (a) => a === '1 1', 10_000);
			judge('G2', 'the agent’s window and pane are the active ones (#{window_active} #{pane_active} = 1 1; 0 0 before the press)', act.ok && activeBefore === '0 0', { before: activeBefore, after: act.value });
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
			must('G2', `the row of ${S_AGENT} is pressed again`, await pressRow(S_AGENT));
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

		it('G3: a Background row opens a claude-attach tab running `ssh -t <host> claude attach <id>`; again only brings it to the front (契約12 (j)・AC-108-9)', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			const id = X.bg_id;
			const before = await tabs();
			const mark = await ipcMark();
			const logMark = sshLog().length;
			const attachBefore = attachesOf(id).length;
			const pathsBefore = attachPathsOf(id).length;
			must('G3', `the row of ${S_BG} is pressed`, await pressRow(S_BG));
			const title = claudeTabTitle(S_BG);
			const t = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
			const open = await answered(mark, 'agent_panel_open', 30_000);
			judge('G3', `agent_panel_open answers attach ${id} on host ${X.alias}`, !!open && open.ok && bodyOf(open).action === 'attach' && bodyOf(open).id === id && bodyOf(open).host === X.alias, { answer: open && brief([open]) });
			const made = titled(t.value, title);
			const tabId = made[0]?.id ?? null;
			judge('G3', `exactly one tab “${title}” after the press, none before, and it is in front`, t.ok && made.length === 1 && titled(before, title).length === 0, { before, after: t.value });
			const att = await answered(mark, 'claude_attach_open', 30_000);
			judge('G3', `claude_attach_open is asked with the session id ${id} and answers`, !!att && att.ok && argOf(att, 'sessionId') === id, { claude_attach_open: att && brief([att]) });
			const runs = await waitFor(() => attachesOf(id).slice(attachBefore), (l) => l.length >= 1, 30_000);
			await pause(2_000);
			const all = attachesOf(id).slice(attachBefore);
			judge('G3', `the fake claude on ${X.alias} got “attach ${id}” once, over ssh`, runs.ok && all.length === 1 && all[0]!.side === 'ssh', { runs: all });
			const lines = sshLog().slice(logMark);
			judge('G3', `the tab’s login shell ran ${claudeAttachWant(id)} (the logging wrapper: ssh -t, the host, the read's PATH, the remote claude, the id quoted)`, lines.filter((l) => isClaudeAttachLine(l, id)).length === 1, { ssh_log: lines, want: claudeAttachWant(id) });
			const paths = attachPathsOf(id).slice(pathsBefore);
			judge('G3', `the fake claude got the read's PATH (it holds ${X.node_bin}, which sshd's default PATH has not)`, paths.length === 1 && paths[0]!.path.split(':').includes(X.node_bin), { paths, node_bin: X.node_bin, remote_path: X.remote_path });
			await shot('req108s2-g3-claude-attach').catch(() => undefined);

			if (!tabId) return;
			await anotherTabInFront('G3', tabId);
			const before2 = await tabs();
			const mark2 = await ipcMark();
			must('G3', `the row of ${S_BG} is pressed again`, await pressRow(S_BG));
			const front = await waitFor(tabs, (l) => frontTab(l)?.id === tabId, 15_000);
			judge('G3', 'again: the tab made by the first press is in front', front.ok, { front: frontTab(front.value), tab: tabId });
			await pause(3_000);
			const after2 = await tabs();
			judge('G3', 'again: no tab is made', sameTabs(before2, after2) && titled(after2, title).length === 1, { before: before2, after: after2 });
			judge('G3', `again: the fake claude got no second “attach ${id}”`, attachesOf(id).length === attachBefore + 1, { runs: attachesOf(id) });
			fact('G3', 'again: the IPC', { ipc: brief(await ipcAfter(mark2)) });
		});

		it('G4: a row outside tmux and Background opens nothing and says why in one line (契約12・AC-108-9)', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			const before = await tabs();
			const frontBefore = frontTab(before);
			const mark = await ipcMark();
			const logMark = sshLog().length;
			const runsBefore = claudeLog().length;
			must('G4', `the row of ${S_OTHER} is pressed`, await pressRow(S_OTHER));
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

		it('G5: “+” ▸ Claude Code makes a session in the root on the machine, attaches it and starts claude there; its row comes by the next read (契約13・14・AC-108-10)', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			must('G5', '“+” is pressed', await clickInPanel('[data-testid="agents-new"]'));
			const menu = await waitFor(readPanel, (v) => (v.launchMenu ?? []).length > 0, 10_000);
			judge('G5', `its menu: ${CLAUDE_CODE_LABEL} / ${CODEX_LABEL}, ${CLAUDE_CODE_LABEL} enabled`, JSON.stringify((menu.value.launchMenu ?? []).map((m) => m.text)) === JSON.stringify([CLAUDE_CODE_LABEL, CODEX_LABEL]) && (menu.value.launchMenu ?? []).some((m) => m.text === CLAUDE_CODE_LABEL && m.enabled), { menu: menu.value.launchMenu });
			must('G5', `“${CLAUDE_CODE_LABEL}” is pressed`, await clickLaunchItem(CLAUDE_CODE_LABEL));
			const field = await waitFor(readPanel, (v) => v.nameInput !== null, 10_000);
			must('G5', `the name field opens with “${CLAUDE_CODE_LABEL}” beside it`, field.ok && field.value.launchLabel === CLAUDE_CODE_LABEL, { launch: field.value.launchLabel });
			fact('G5', 'the name field’s default value', { value: field.value.nameInput });
			const before = await tabs();
			const serverBefore = serverSessions();
			const startsBefore = startsOf().length;
			const mark = await ipcMark();
			must('G5', `the name field takes “${S_NEW}” and Enter`, await nameFieldEnter(S_NEW));
			const made = await answered(mark, 'agent_panel_new_session', 60_000);
			const answer = bodyOf(made);
			judge('G5', `agent_panel_new_session is asked with { kind: claude, name: ${S_NEW} } and answers that name on host ${X.alias}`, !!made && made.ok && argOf(made, 'kind') === 'claude' && argOf(made, 'name') === S_NEW && answer.name === S_NEW && answer.host === X.alias, { ipc: made && brief([made]) });
			const onServer = await waitFor(async () => sessionOn(S_NEW), (s) => s !== null, 20_000);
			const added = serverSessions().filter((s) => !serverBefore.some((b) => b.id === s.id));
			judge('G5', `the SSH side gains exactly one session, ${S_NEW}, with the id the answer gave`, onServer.ok && added.length === 1 && added[0]!.name === S_NEW && answer.id === added[0]!.id, { added, answer_id: answer.id });
			const pathShown = onServer.value ? tmuxOr(['display-message', '-p', '-t', onServer.value.id, '#{session_path}']) : '';
			judge('G5', `its #{session_path} is the root’s path ${X.proj}`, pathShown === X.proj, { session_path: pathShown });
			const title = tmuxTabTitle(S_NEW);
			const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
			judge('G5', `a tab “${title}” is made and in front`, tab.ok && titled(before, title).length === 0 && titled(tab.value, title).length === 1, { before, after: tab.value });
			const clients = await waitFor(async () => (onServer.value ? clientsOf(onServer.value.id) : []), (c) => c.length >= 1, 30_000);
			judge('G5', `the SSH side’s server has a client on ${S_NEW}`, clients.ok, { clients: clients.value });
			const started = await waitFor(async () => startsOf().slice(startsBefore), (l) => l.length >= 1, 45_000, 250);
			const startedAt = Date.now();
			await pause(2_000);
			const runs = startsOf().slice(startsBefore);
			judge('G5', `the fake claude (${X.which_claude}) is started once, in the root’s folder ${X.proj}, with no argument`, started.ok && runs.length === 1 && runs[0]!.pwd === X.proj && runs[0]!.args === '', { runs });
			await shot('req108s2-g5-new').catch(() => undefined);
			// 契約14: the session's row (the fake added it at its start) is in the panel by the next 5-second read.
			if (!started.ok) return;
			const row = await waitFor(readPanel, (v) => rowOf(v, S_MADE) !== null, Math.max(0, NEXT_READ_MS - (Date.now() - startedAt)), 100);
			const afterMs = Date.now() - startedAt;
			const r = rowOf(row.value, S_MADE);
			if (row.ok) {
				judge('G5', `the row ${S_MADE} of the new session is in the panel within ${NEXT_READ_MS} ms of claude’s start (the next read)`, afterMs <= NEXT_READ_MS, { after_ms: afterMs, row: r });
				judge('G5', `...its place is “${title}”`, r?.place === title, { row: r });
			} else {
				const focused = await isFocused(MAIN);
				if (focused !== true) environment('G5', 'the window is not the app’s key window: the 5-second read runs only while it is, so the next read did not come', { after_ms: afterMs, focused, frontmost_pid: frontmostPid(), app_pid: pid });
				else judge('G5', `the row ${S_MADE} of the new session is in the panel within ${NEXT_READ_MS} ms of claude’s start (the next read)`, false, { after_ms: afterMs, rows: row.value.rows });
			}
		});

		it('G8: the row of a worktree outside the root opens its claude-attach tab on the machine (Issue #1022・契約12 (j))', async function () {
			if (!usable) return this.skip();
			if (!g1ok) throw new Error('G1 did not list the rows');
			const id = X.wt_id;
			const listed = await waitFor(readPanel, (v) => rowOf(v, S_WT) !== null, 15_000, 250);
			must('G8', `the panel lists ${S_WT} (the worktree outside the root, ${X.wt})`, listed.ok, { rows: listed.value.rows });
			const before = await tabs();
			const mark = await ipcMark();
			const logMark = sshLog().length;
			const attachBefore = attachesOf(id).length;
			const pathsBefore = attachPathsOf(id).length;
			must('G8', `the row of ${S_WT} is pressed`, await pressRow(S_WT));
			const title = claudeTabTitle(S_WT);
			const t = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
			const open = await answered(mark, 'agent_panel_open', 30_000);
			judge('G8', `agent_panel_open answers attach ${id} on host ${X.alias}`, !!open && open.ok && bodyOf(open).action === 'attach' && bodyOf(open).id === id && bodyOf(open).host === X.alias, { answer: open && brief([open]) });
			judge('G8', `exactly one tab “${title}” after the press, none before, and it is in front`, t.ok && titled(t.value, title).length === 1 && titled(before, title).length === 0, { before, after: t.value });
			const att = await answered(mark, 'claude_attach_open', 30_000);
			judge('G8', `claude_attach_open is asked with the session id ${id} and answers`, !!att && att.ok && argOf(att, 'sessionId') === id, { claude_attach_open: att && brief([att]) });
			const runs = await waitFor(() => attachesOf(id).slice(attachBefore), (l) => l.length >= 1, 30_000);
			await pause(2_000);
			const all = attachesOf(id).slice(attachBefore);
			judge('G8', `the fake claude on ${X.alias} got “attach ${id}” once, over ssh`, runs.ok && all.length === 1 && all[0]!.side === 'ssh', { runs: all });
			const lines = sshLog().slice(logMark);
			judge('G8', `the tab’s login shell ran ${claudeAttachWant(id)}`, lines.filter((l) => isClaudeAttachLine(l, id)).length === 1, { ssh_log: lines, want: claudeAttachWant(id) });
			const paths = attachPathsOf(id).slice(pathsBefore);
			judge('G8', `the fake claude got the read's PATH (it holds ${X.node_bin})`, paths.length === 1 && paths[0]!.path.split(':').includes(X.node_bin), { paths });
			const v = await readPanel();
			judge('G8', 'no one line in the panel (the row was found)', v.clickNotice === null, { clickNotice: v.clickNotice });
			fact('G8', 'the IPC after the press', { ipc: brief(await ipcAfter(mark)) });
			await shot('req108s2-g8-worktree').catch(() => undefined);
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
			const failed = (v: PanelView) => v.notice !== null && v.rows.length === 0;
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
			fact('G7', 'the panel and the listing after the stop', { view: r.value, nudged, list_nudged: listNudged, agent_panel_list: brief(lists.slice(-3)) });
			judge('G7', 'agent_panel_list answers the failure (remote, a reason, no rows)', !!last && bodyOf(last).remote === true && (bodyOf(last).rows as unknown[] | undefined)?.length === 0 && reason.length > 0, { reason });
			judge('G7', 'the panel shows exactly one line, the reason the listing gave', r.ok && r.value.lines.length === 1 && r.value.notice === reason, { lines: r.value.lines, reason });
			judge('G7', 'no row is left (the last rows are not shown)', r.value.rows.length === 0, { rows: r.value.rows });
			judge('G7', '“+” is greyed', r.value.plusDisabled === true, { plusDisabled: r.value.plusDisabled });
			judge('G7', `“${AGENTS_PANEL_REMOTE_MESSAGE}” is not shown`, !r.value.text.includes(AGENTS_PANEL_REMOTE_MESSAGE), { text: r.value.text });
		});
	} else {
		const byName: Record<string, ARow> = {};
		let ready = false;
		let win: string | null = null;
		let tmuxTabId: string | null = null;
		let claudeTabId: string | null = null;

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

		it('G6: a remote row of the Agents window opens / brings forward the ssh root’s window and shows its tmux / claude-attach tab there (契約12b・AC-108-12)', async function () {
			if (!usable) return this.skip();
			if (!ready) throw new Error('S0 did not list the rows');
			const session = sessionOn(S_AGENT);
			if (!session) {
				environment('G6', `the SSH side has no ${S_AGENT}`);
				return;
			}
			const tmuxTitle = tmuxTabTitle(S_AGENT);
			const claudeTitle = claudeTabTitle(S_BG);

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

			// b) g108-bg: the window is there — it comes forward and the claude-attach tab is made there.
			const docsB = await docWindows();
			const attachBefore = attachesOf(X.bg_id).length;
			const pathsBeforeB = attachPathsOf(X.bg_id).length;
			const logMarkB = sshLog().length;
			const pb = await pressAgentsRow('G6', byName[S_BG]!);
			judge('G6', `b) ${S_BG}: agents_open_root answers focused (the window of ${X.proj_uri} is open)`, actionOf(pb.answer) === 'focused', { how: pb.how, answer: pb.answer && pb.answer.body });
			await judgeFront('G6', 'b) the window of the root', win!);
			const tb = await inWindow(win!, () => waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.title === claudeTitle, 30_000, 300));
			claudeTabId = titled(tb.value, claudeTitle)[0]?.id ?? null;
			judge('G6', `b) in that window exactly one tab “${claudeTitle}” is in front`, tb.ok && titled(tb.value, claudeTitle).length === 1, { tabs: tb.value });
			const runs = await waitFor(() => attachesOf(X.bg_id).slice(attachBefore), (l) => l.length >= 1, 30_000);
			await pause(2_000);
			const all = attachesOf(X.bg_id).slice(attachBefore);
			judge('G6', `b) the fake claude got “attach ${X.bg_id}” once, over ssh`, runs.ok && all.length === 1 && all[0]!.side === 'ssh', { runs: all });
			judge('G6', `b) the tab ran ${claudeAttachWant(X.bg_id)}`, sshLog().slice(logMarkB).filter((l) => isClaudeAttachLine(l, X.bg_id)).length === 1, { ssh_log: sshLog().slice(logMarkB), want: claudeAttachWant(X.bg_id) });
			const pathsB = attachPathsOf(X.bg_id).slice(pathsBeforeB);
			judge('G6', `b) the fake claude got the read's PATH (it holds ${X.node_bin})`, pathsB.length === 1 && pathsB[0]!.path.split(':').includes(X.node_bin), { paths: pathsB, node_bin: X.node_bin, remote_path: X.remote_path });
			judge('G6', 'b) no document window was added', same(await docWindows(), docsB), { before: docsB, after: await docWindows() });
			await inWindow(win!, () => shot('req108s2-g6-b-claude')).catch(() => undefined);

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

			// d) g108-bg again: the claude-attach tab comes to the front; none is added, no second attach.
			const tabsD = await inWindow(win!, () => tabs());
			const pd = await pressAgentsRow('G6', byName[S_BG]!);
			judge('G6', `d) ${S_BG} again: agents_open_root answers focused`, actionOf(pd.answer) === 'focused', { answer: pd.answer && pd.answer.body });
			const td = await inWindow(win!, () => waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.id === claudeTabId, 20_000, 300));
			judge('G6', `d) the tab “${claudeTitle}” made by b) is in front again`, td.ok && claudeTabId !== null, { front: frontTab(td.value), tab: claudeTabId });
			await pause(3_000);
			const tabsD2 = await inWindow(win!, () => tabs());
			judge('G6', 'd) no tab is added in that window', sameTabs(tabsD, tabsD2) && titled(tabsD2, claudeTitle).length === 1, { before: tabsD, after: tabsD2 });
			judge('G6', `d) the fake claude got no second “attach ${X.bg_id}”`, attachesOf(X.bg_id).length === attachBefore + 1, { runs: attachesOf(X.bg_id) });

			// e) g108-other: the window comes forward and its Agents panel says why in one line; no tab.
			const tabsE = await inWindow(win!, () => tabs());
			const pe = await pressAgentsRow('G6', byName[S_OTHER]!);
			judge('G6', `e) ${S_OTHER}: agents_open_root answers focused`, actionOf(pe.answer) === 'focused', { answer: pe.answer && pe.answer.body });
			const le = await inWindow(win!, () => waitFor(() => safe(readPanel, null as PanelView | null), (v) => v?.clickNotice != null, 10_000, 150));
			judge('G6', `e) that window’s Agents panel shows “${OTHER_NOTICE}”`, le.value?.clickNotice === OTHER_NOTICE, { clickNotice: le.value?.clickNotice ?? null });
			await pause(2_000);
			const tabsE2 = await inWindow(win!, () => tabs());
			judge('G6', 'e) no tab is added in that window', sameTabs(tabsE, tabsE2), { before: tabsE, after: tabsE2 });
			judge('G6', 'e) no document window was added', same(await docWindows(), docsB));
			await inWindow(win!, () => shot('req108s2-g6-e-other')).catch(() => undefined);

			// f) Issue #1022: g108-wt (cwd: the worktree outside the root; root: the root) — the window of the root comes forward
			// and its claude-attach tab is made there (the window's Agents panel finds the row in its range).
			const wtRow = byName[S_WT];
			if (!judge('G6', `f) ${S_WT} is a row of the Agents window (S0)`, !!wtRow)) return;
			const wtTitle = claudeTabTitle(S_WT);
			const tabsF = await inWindow(win!, () => tabs());
			const attachF = attachesOf(X.wt_id).length;
			const pathsF = attachPathsOf(X.wt_id).length;
			const logMarkF = sshLog().length;
			const pf = await pressAgentsRow('G6', wtRow!);
			judge('G6', `f) ${S_WT}: agents_open_root answers focused (the window of its root ${X.proj_uri})`, actionOf(pf.answer) === 'focused', { how: pf.how, answer: pf.answer && pf.answer.body });
			await judgeFront('G6', 'f) the window of the root', win!);
			const tf = await inWindow(win!, () => waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.title === wtTitle, 30_000, 300));
			judge('G6', `f) in that window exactly one tab “${wtTitle}” is in front (none before)`, tf.ok && titled(tf.value, wtTitle).length === 1 && titled(tabsF, wtTitle).length === 0, { before: tabsF, after: tf.value });
			const runsF = await waitFor(() => attachesOf(X.wt_id).slice(attachF), (l) => l.length >= 1, 30_000);
			await pause(2_000);
			const allF = attachesOf(X.wt_id).slice(attachF);
			judge('G6', `f) the fake claude got “attach ${X.wt_id}” once, over ssh`, runsF.ok && allF.length === 1 && allF[0]!.side === 'ssh', { runs: allF });
			judge('G6', `f) the tab ran ${claudeAttachWant(X.wt_id)}`, sshLog().slice(logMarkF).filter((l) => isClaudeAttachLine(l, X.wt_id)).length === 1, { ssh_log: sshLog().slice(logMarkF), want: claudeAttachWant(X.wt_id) });
			const pathsFF = attachPathsOf(X.wt_id).slice(pathsF);
			judge('G6', `f) the fake claude got the read's PATH (it holds ${X.node_bin})`, pathsFF.length === 1 && pathsFF[0]!.path.split(':').includes(X.node_bin), { paths: pathsFF });
			const lf = await inWindow(win!, () => safe(readPanel, null as PanelView | null));
			// (e)'s line may still be on its 4 seconds; any other line means the row was not found there.
			judge('G6', 'f) no new one line in that window’s Agents panel (the row was found there)', lf?.clickNotice == null || lf.clickNotice === OTHER_NOTICE, { clickNotice: lf?.clickNotice ?? null });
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
