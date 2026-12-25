import { browser } from "@wdio/globals";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { invokeFromPage, report, shot } from "../gate-helpers";

/**
 * 要件129 (ssh のマシンの Dashboard と、リモートのフォルダを選ぶ Select Folder…) — the device check of AC-129-5 and the
 * device side of 契約1・2 against the live webviews of a webdriver build on a real screen (docs/requirements/req-129.md).
 *
 * No real input, no AX press, no clipboard, no app of the user's brought forward: the Agents window is shown by the
 * command the StatusBar's count calls (`agents_show_window`); buttons and rows are pressed by webdriver clicks; a
 * double-click is webdriver's double click (or, when the driver has no actions, a `dblclick` event on the row); keys
 * are webdriver keys or, when they do not reach the page, `keydown` events in the page — the `how` of each is recorded.
 * "In front" = the window is the app's key window (`plugin:window|is_focused`) and the build under test is the frontmost
 * application (`axtool frontmost`, NSWorkspace, no permission needed); window levels are read from outside with
 * `axtool cgwins` (CGWindowList, layer 0 only) by the Agents window's own frame.
 *
 * The OS dialogs are never shown: every Dashboard window the spec uses gets a trap at the IPC seam (the page's `fetch`
 * to ipc://localhost/, as issue917 / req10a) BEFORE anything is pressed there. It answers every `plugin:dialog|*` call
 * itself (`open` / `save` → null = cancelled, the others → false) and records it, and records (passing them through)
 * `list_remote_folders` and `set_root` (keeping set_root's answer). So "Select Folder… did not call the local dialog" is
 * read from the trap, and a regression that calls it shows no native panel. The trap is armed (`armTrap`) only once the
 * page shows the Dashboard and right before each press, and proved live by a probe it answers itself; without a live
 * trap nothing is pressed (`environment`). A trap put in before the page loaded is lost with that document (the first
 * run's G6). `trapSeen` throws when the page has no trap.
 *
 * Reading the root: `__test_list_windows` gives the root a window was OPENED with (`initial_args.root`), not the root it
 * has now. It is used only for "opened with no root"; the root after Open is read from set_root's answer (the root_uri
 * Rust adopted), the title Rust gave the window (`plugin:window|title`) and the Explorer rows' URIs.
 * No object the page returns has a key named `error` (tauri-plugin-webdriver takes it as the script's failure: the first
 * run's G5 stopped on the sheet's line that way).
 *
 * Fixtures (run-gate-spec.sh req129 = the preparation of `req125`, without its NOREAD / window-only hosts): the app
 * runs in the disposable sshd's fake home ($VELLIS_E2E_SSH_HOME); agents.remoteHosts = [vellis-e2e (the sshd),
 * <user>@127.0.0.1:<a port nothing listens on> (Can't connect)]; the fake `claude` lists sessions on both sides, so the
 * Agents window knows vellis-e2e's home. In that home run-gate-spec.sh made ($VELLIS_GATE_REQ129_FOLDER = p129):
 *   <home>/.hidden129/                     a hidden folder (not listed)
 *   <home>/p129/alpha/inner129/            alpha has one folder ...
 *   <home>/p129/alpha/readme129.md         ... and one file (the Explorer shows both after Open)
 *   <home>/p129/Beta/  <home>/p129/gamma/  (name order ignoring case: alpha, Beta, gamma)
 *   <home>/p129/.hidden129/                a hidden folder (not listed)
 *   <home>/p129/file129.md                 a file (not listed)
 *   <home>/p129/evil<U+202E>gpj129/       a folder whose name has a bidi control (not listed: 要件129 仕上げ・契約4 の 1)
 * The first window ("main") is a document window on the sshd's root (scripts/e2e-launch.sh).
 *
 * Gates (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req129-report.jsonl`; `pass` true / false, a line without
 * `pass` is a fact, `environment` = the environment stopped the reading):
 *   G1  契約1 の 1・2・3・AC-129-5: with the Agents window's Always on Top on, vellis-e2e's New Window → exactly one new
 *       window, root none (__test_list_windows), the Dashboard with `on vellis-e2e` (+ the `ssh` mark) in its top row and
 *       no note; it is the app's key window, the build under test is in front, the Agents window is still always on top,
 *       shown and above the normal window level (契約2 の 4 of 要件125). The pin is put back off.
 *   G2  契約2 の 1・2・3: Select Folder… there → no `plugin:dialog|*` call; the remote folder sheet opens, titled
 *       `Select Folder on vellis-e2e`; it starts at the machine's home (the path field = $VELLIS_E2E_SSH_HOME) and lists
 *       exactly the home's folders that are not hidden, in name order ignoring case (read from the disk here), p129
 *       among them, no hidden folder; `list_remote_folders` was called with `~` and no host.
 *   G3  契約2 の 2・7: a double-click on p129 → p129's folders (alpha, Beta, gamma; no .hidden129, no file129.md, no
 *       evil<U+202E>gpj129 — 要件129 仕上げ: no name with a bidi control);
 *       Arrow Down selects the first row; a click on alpha + Return → alpha (inner129); the up button → p129; Command +
 *       Up → the home; the path field `~/p129/gamma` + Return → gamma (no folders: `No folders`); the path field
 *       `<home>/p129` + Return → p129; then a double-click on alpha.
 *   G4  契約2 の 4・契約1 の 4: Open (no row selected) → the same window's root is `ssh://vellis-e2e<home>/p129/alpha`
 *       (set_root answered that root_uri; the title `alpha — ssh: vellis-e2e`; the Explorer rows under it), no new window, the sheet and the Dashboard are gone, the Explorer lists inner129 and
 *       readme129.md, `set_root` was called with that URI, still no `plugin:dialog|*` call. The window is no longer
 *       bound: `list_remote_folders` from it is refused (`This window is not bound to a machine.`).
 *   G5  契約2 の 6・7・AC-129-5: the Can't connect host's New Window → a Dashboard bound to it; Select Folder… → the sheet
 *       `Select Folder on <host>` shows ONE line of English (`Could not open the folder: …`, no line break, printable
 *       ASCII) and stays open (still there 3 s later, the window too); Cancel closes it (the Dashboard stays, still
 *       bound, root none); Select Folder… again, then Escape closes it. No `plugin:dialog|*` call.
 *   G6  契約2 の 1 (the other side): a Dashboard with no binding (`new_window` without a root from the document window —
 *       the Rust path of Command + N) has no `on <host>`; its Select Folder… calls the local dialog (`plugin:dialog|open`,
 *       a folder dialog — answered "cancelled" by the trap, so no panel is shown) and opens no remote folder sheet and
 *       no `list_remote_folders`. `list_remote_folders` from it is refused.
 *   G7  要件129 仕上げの直し (req-129.md 判断の記録): another New Window of vellis-e2e → its sheet at the home. Tab ×12 and
 *       Shift + Tab ×12 (webdriver keys) from the path field: the focus never goes behind the sheet (judged only when the
 *       keys move the focus at all; else an `environment` row — the jsdom tests hold it). The path field written WITHOUT
 *       Return to a folder that does not exist (under the disposable home), Open → `list_remote_folders` of the field
 *       first, the sheet stays with one line, no set_root; Open again with that failed text left → read again, stays.
 *       The field written `~/p129/gamma` (no Return), Open → the field read first, then set_root; Rust adopted
 *       `ssh://vellis-e2e<home>/p129/gamma`; the sheet and the Dashboard are gone; no local dialog.
 *   R   (sanity) `list_remote_folders` from the document window is refused.
 * The last `it` fails when any judgement failed, so the wdio exit status is the verdict.
 *
 * Build and run (no screen lock):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate129
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate129 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req129
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === "1";
const REPORT = "req129-report.jsonl";
const SSH_ALIAS = process.env.VELLIS_E2E_SSH_ALIAS ?? "vellis-e2e";
const SSH_HOME = process.env.VELLIS_E2E_SSH_HOME ?? "";
const DEAD = process.env.VELLIS_GATE_REQ129_DEAD_HOST ?? "";
const FOLDER = process.env.VELLIS_GATE_REQ129_FOLDER ?? "p129";
const axtool = process.env.VELLIS_GATE_AXTOOL ?? "";
const bin = process.env.VELLIS_GATE_BIN ?? "";

const MAIN = "main";
const AGENTS = "agents";
const BUTTON = '[data-testid="agents-machine-new-window"]';
const SHEET = '[data-testid="remote-folder-sheet"]';
const ROW = '[data-testid="remote-folder-row"]';
const NOT_BOUND = "This window is not bound to a machine.";

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
function judge(
  gate: string,
  item: string,
  pass: boolean,
  extra: Record<string, unknown> = {},
): boolean {
  report(REPORT, { gate, item, pass, ...extra });
  if (!pass) fails.push(`${gate}: ${item}`);
  return pass;
}
function fact(
  gate: string,
  item: string,
  extra: Record<string, unknown> = {},
): void {
  report(REPORT, { gate, item, ...extra });
}
function environment(
  gate: string,
  item: string,
  extra: Record<string, unknown> = {},
): void {
  report(REPORT, { gate: "environment", for: gate, item, ...extra });
}

// --- the disk (the sshd's home is a folder of this Mac) -----------------------------------------------

/** The home as written and as resolved (either may be what the remote's $HOME says). */
function homeForms(): string[] {
  const forms = new Set<string>([SSH_HOME]);
  try {
    forms.add(fs.realpathSync(SSH_HOME));
  } catch {
    /* not there: judged in setup */
  }
  return [...forms].filter(Boolean);
}
/** Under the disposable sshd's home (so its names may go into the report; never the user's real home). */
function insideHome(p: string | null): boolean {
  return (
    p !== null && homeForms().some((h) => p === h || p.startsWith(`${h}/`))
  );
}
/** 文字の向きを変える書式の文字(bidi の制御): 要件129 仕上げで一覧から外す(契約4 の 1)。 */
const BIDI_CONTROL = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/;
/** The folder of the fixture whose name has U+202E (run-gate-spec.sh req129): never listed. */
const BIDI_FOLDER = "evil\u202Egpj129";
/** The folders the sheet should list for `dir`: folders only (not links), no hidden ones, no name with a control
 * character or a bidi control (要件129 仕上げ), name order ignoring case. */
function expectedFolders(dir: string): string[] {
  const names = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(
      (d) =>
        d.isDirectory() &&
        !d.name.startsWith(".") &&
        !BIDI_CONTROL.test(d.name) &&
        ![...d.name].some(
          (c) =>
            c.charCodeAt(0) < 0x20 ||
            (c.charCodeAt(0) >= 0x7f && c.charCodeAt(0) <= 0x9f),
        ),
    )
    .map((d) => d.name);
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return names.sort(
    (a, b) => cmp(a.toLowerCase(), b.toLowerCase()) || cmp(a, b),
  );
}
/** `p` with the home in front replaced by the home as the sheet showed it (`shown`). */
function underShownHome(shownHome: string, rel: string): string {
  return rel ? `${shownHome}/${rel}` : shownHome;
}

// --- outside readings (axtool: NSWorkspace / CGWindowList only, no AX permission needed) ------------

function ax(args: string[]): Record<string, unknown>[] | null {
  if (!axtool) return null;
  try {
    const out = execFileSync(axtool, args, {
      encoding: "utf8",
      env: { ...process.env, AXTOOL_EXPECT_EXE: bin },
      timeout: 30_000,
    });
    return out
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  } catch {
    return null;
  }
}
function appPid(): number | null {
  const pids = (ax(["pids-of-exe", bin]) ?? [])
    .map((r) => Number(r.pid))
    .filter((p) => Number.isInteger(p) && p > 0);
  const apps = pids.filter((p) => {
    try {
      return !execFileSync("ps", ["-p", String(p), "-o", "args="], {
        encoding: "utf8",
        timeout: 10_000,
      }).includes("--agents-tmux-relay");
    } catch {
      return false;
    }
  });
  return apps.length === 1 ? apps[0]! : null;
}
function frontmostPid(): number | null {
  const p = Number(ax(["frontmost"])?.[0]?.pid);
  return Number.isInteger(p) && p > 0 ? p : null;
}
function screenLocked(): boolean {
  try {
    const out = execFileSync("ioreg", ["-n", "Root", "-d1", "-a"], {
      encoding: "utf8",
      timeout: 10_000,
    });
    return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
  } catch {
    return false;
  }
}
type Frame = { x: number; y: number; w: number; h: number };
/** On-screen windows of the app at the NORMAL level (cgwins lists layer 0 only) with this frame. */
function normalLevelWindowsAt(pid: number, f: Frame): number | null {
  const rows = ax(["cgwins", String(pid)]);
  if (rows === null) return null;
  const near = (a: unknown, b: number) => Math.abs(Number(a) - b) <= 2;
  return rows.filter(
    (r) =>
      r.onscreen === true &&
      near(r.x, f.x) &&
      near(r.y, f.y) &&
      near(r.w, f.w) &&
      near(r.h, f.h),
  ).length;
}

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
const pause = (ms: number) => browser.pause(ms);
async function waitFor<T>(
  read: () => Promise<T>,
  ok: (v: T) => boolean,
  timeout: number,
  interval = 300,
): Promise<{ ok: boolean; value: T }> {
  const start = Date.now();
  let value = await read();
  while (!ok(value)) {
    if (Date.now() - start > timeout) return { ok: false, value };
    await pause(interval);
    value = await read();
  }
  return { ok: true, value };
}

interface WinState {
  focused: boolean | null;
  visible: boolean | null;
  minimized: boolean | null;
  onTop: boolean | null;
  frame: Frame | null;
}
/** What the app says of its windows (`plugin:window|…`, read-only, asked from the document window `main`). */
async function winStates(labels: string[]): Promise<Record<string, WinState>> {
  const raw = await inWindow(MAIN, () =>
    browser.executeAsync<Record<string, Record<string, unknown>>, [string[]]>(
      (ls, done) => {
        const internals = (
          window as unknown as {
            __TAURI_INTERNALS__: {
              invoke: (cmd: string, args?: unknown) => Promise<unknown>;
            };
          }
        ).__TAURI_INTERNALS__;
        const ask = (cmd: string, label: string) =>
          internals.invoke(`plugin:window|${cmd}`, { label }).then(
            (v) => v,
            () => null,
          );
        Promise.all(
          ls.map((label) =>
            Promise.all([
              ask("is_focused", label),
              ask("is_visible", label),
              ask("is_minimized", label),
              ask("is_always_on_top", label),
              ask("outer_position", label),
              ask("outer_size", label),
              ask("scale_factor", label),
            ]).then(
              ([focused, visible, minimized, onTop, pos, size, scale]) =>
                [
                  label,
                  { focused, visible, minimized, onTop, pos, size, scale },
                ] as const,
            ),
          ),
        ).then(
          (entries) => done(Object.fromEntries(entries)),
          () => done({}),
        );
      },
      labels,
    ),
  );
  const bool = (v: unknown) => (typeof v === "boolean" ? v : null);
  const out: Record<string, WinState> = {};
  for (const [label, r] of Object.entries(raw)) {
    const pos = r.pos as { x?: unknown; y?: unknown } | null;
    const size = r.size as { width?: unknown; height?: unknown } | null;
    const scale = typeof r.scale === "number" && r.scale > 0 ? r.scale : null;
    const nums = [pos?.x, pos?.y, size?.width, size?.height];
    out[label] = {
      focused: bool(r.focused),
      visible: bool(r.visible),
      minimized: bool(r.minimized),
      onTop: bool(r.onTop),
      frame:
        scale !== null && nums.every((n) => typeof n === "number")
          ? {
              x: (nums[0] as number) / scale,
              y: (nums[1] as number) / scale,
              w: (nums[2] as number) / scale,
              h: (nums[3] as number) / scale,
            }
          : null,
    };
  }
  return out;
}
interface WindowSnap {
  label: string;
  root: string | null;
}
async function listWindows(): Promise<WindowSnap[]> {
  const r = await inWindow(MAIN, () =>
    invokeFromPage<WindowSnap[]>("__test_list_windows"),
  );
  return r.value ?? [];
}
async function rootOf(
  label: string,
): Promise<{ found: boolean; root: string | null }> {
  const r = await waitFor(
    () => listWindows(),
    (l) => l.some((w) => w.label === label),
    8_000,
  );
  const w = r.value.find((x) => x.label === label);
  return { found: w !== undefined, root: w?.root ?? null };
}
/** The title Rust gave the window `label` (`plugin:window|title`, read-only, asked from the document window). */
async function windowTitle(label: string): Promise<string | null> {
  const r = await inWindow(MAIN, () =>
    invokeFromPage<string>("plugin:window|title", { label }),
  );
  return typeof r.value === "string" ? r.value : null;
}
/** Invoke from the page; the answer as { ok, value, message } (no `error` key: tauri-plugin-webdriver takes it as a failure). */
async function invokeRaw<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; value: T | null; message: string | null }> {
  return browser.executeAsync<
    { ok: boolean; value: T | null; message: string | null },
    [string, Record<string, unknown>]
  >(
    (c, a, done) => {
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (cmd: string, args?: unknown) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;
      internals.invoke(c, a).then(
        (v) => done({ ok: true, value: v as T, message: null }),
        (e) => done({ ok: false, value: null, message: String(e) }),
      );
    },
    cmd,
    args,
  );
}

// --- the trap at the IPC seam (no OS dialog is ever shown) ------------------------------------------

interface TrapSeen {
  cmd: string;
  args: unknown;
  trapped: boolean;
  t: number;
  /** `set_root` only: what Rust answered (`ok`, and the `root_uri` it adopted). */
  answered?: { ok: boolean; rootUri: string | null };
}
interface Trap {
  seen: TrapSeen[];
}
/** A name the app never invokes: the trap answers it itself (`"trapped"`), so a probe proves the trap is live. */
const TRAP_PROBE = "__gate129_trap_probe";
/**
 * Install the trap in the current window: `plugin:dialog|*` answered here (open / save → null = cancelled, others →
 * false) and recorded; `list_remote_folders` / `set_root` recorded and passed on (`set_root`'s answer kept); the probe
 * answered `"trapped"`. Idempotent per page. A trap put into a window before its page has loaded is lost when the page
 * loads (the first run's G6), so callers arm it with `armTrap` once the page shows the Dashboard, right before a press.
 */
async function installTrap(): Promise<boolean> {
  return browser.execute((probe) => {
    const w = window as unknown as { __gate129?: Trap };
    if (w.__gate129) return true;
    const previousFetch = window.fetch;
    const trap: Trap = { seen: [] };
    w.__gate129 = trap;
    const answer = (value: unknown) =>
      Promise.resolve(
        new Response(JSON.stringify(value), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Tauri-Response": "ok",
          },
        }),
      );
    window.fetch = function (
      this: typeof window,
      input: RequestInfo | URL,
      init?: RequestInit,
    ) {
      const url =
        typeof input === "string"
          ? input
          : input instanceof Request
            ? input.url
            : String(input);
      const prefix = "ipc://localhost/";
      if (url.startsWith(prefix)) {
        const cmd = decodeURIComponent(
          url.slice(prefix.length).split("?")[0] ?? "",
        );
        if (cmd === probe) return answer("trapped");
        const dialog = cmd.startsWith("plugin:dialog|");
        if (dialog || cmd === "list_remote_folders" || cmd === "set_root") {
          let args: unknown = null;
          try {
            args =
              typeof init?.body === "string" ? JSON.parse(init.body) : null;
          } catch {
            args = typeof init?.body === "string" ? init.body : null;
          }
          const entry: TrapSeen = { cmd, args, trapped: dialog, t: Date.now() };
          trap.seen.push(entry);
          if (dialog) {
            return answer(
              cmd === "plugin:dialog|open" || cmd === "plugin:dialog|save"
                ? null
                : false,
            );
          }
          if (cmd === "set_root") {
            return previousFetch.call(this, input, init).then(async (res) => {
              let rootUri: string | null = null;
              try {
                const body = JSON.parse(await res.clone().text()) as {
                  root_uri?: unknown;
                };
                rootUri =
                  typeof body.root_uri === "string" ? body.root_uri : null;
              } catch {
                rootUri = null;
              }
              entry.answered = {
                ok: res.headers.get("Tauri-Response") !== "error",
                rootUri,
              };
              return res;
            });
          }
        }
      }
      return previousFetch.call(this, input, init);
    } as typeof window.fetch;
    return true;
  }, TRAP_PROBE);
}
/**
 * Install the trap (if this page has none) and prove it is live: the probe, sent through `__TAURI_INTERNALS__.invoke`
 * like every page call, must come back as the trap's own answer. When it does not, nothing may be pressed there (a
 * press could show a real panel): an `environment` row, and `false`.
 */
async function armTrap(gate: string): Promise<boolean> {
  await installTrap();
  const r = await invokeRaw<unknown>(TRAP_PROBE, {});
  const live = r.ok && r.value === "trapped";
  if (!live)
    environment(
      gate,
      "the IPC trap is not live in this window (its probe was not answered by it); nothing is pressed",
      r,
    );
  return live;
}
/** What the trap of the current page saw. Throws when the page has no trap (then nothing it saw can be judged). */
async function trapSeen(): Promise<TrapSeen[]> {
  const seen = await browser.execute(() => {
    const t = (window as unknown as { __gate129?: Trap }).__gate129;
    return t ? (JSON.parse(JSON.stringify(t.seen)) as TrapSeen[]) : null;
  });
  if (seen === null)
    throw new Error(
      "req129: the page has no IPC trap (it was replaced?): its calls cannot be read",
    );
  return seen;
}
const dialogCalls = (seen: TrapSeen[]) =>
  seen.filter((s) => s.cmd.startsWith("plugin:dialog|"));

// --- the Agents window ---------------------------------------------------------------------------

const machineSel = (name: string) =>
  `[data-testid="agents-machine"][data-machine="${name.replace(/"/g, '\\"')}"]`;

async function readNotes(): Promise<Record<string, string | null>> {
  return inWindow(AGENTS, () =>
    browser.execute(() => {
      const out: Record<string, string | null> = {};
      for (const m of Array.from(
        document.querySelectorAll('[data-testid="agents-machine"]'),
      )) {
        out[m.getAttribute("data-machine") ?? ""] =
          (
            m.querySelector('[data-testid="agents-machine-note"]')
              ?.textContent ?? ""
          ).trim() || null;
      }
      return out;
    }),
  );
}

async function openAgentsWindow(): Promise<boolean> {
  const shown = await inWindow(MAIN, () =>
    invokeFromPage<null>("agents_show_window"),
  );
  fact("setup", "agents_show_window from the document window", {
    ok: shown.ok,
    error: shown.error,
  });
  const found = await waitFor(
    () => browser.getWindowHandles(),
    (h) => h.includes(AGENTS),
    15_000,
  );
  if (
    !judge("setup", 'the window labelled "agents" exists', found.ok, {
      handles: found.value,
    })
  )
    return false;
  const view = await inWindow(AGENTS, () =>
    waitFor(
      () =>
        browser.execute(
          () =>
            document.querySelector('[data-testid="agents-window-view"]') !==
            null,
        ),
      (v) => v,
      20_000,
    ),
  );
  return judge("setup", "the Agents window shows its view", view.ok);
}

/** Press a machine's New Window and wait for one new window handle. */
async function newWindowOf(
  gate: string,
  machine: string,
): Promise<{ label: string | null; frontBefore: number | null }> {
  const before = new Set(await browser.getWindowHandles());
  const frontBefore = frontmostPid();
  await inWindow(AGENTS, () =>
    browser.$(`${machineSel(machine)} ${BUTTON}`).click(),
  );
  const r = await waitFor(
    () => browser.getWindowHandles(),
    (h) => h.some((x) => !before.has(x)),
    15_000,
  );
  const added = r.value.filter((x) => !before.has(x));
  judge(
    gate,
    `${machine}'s New Window opened exactly one new window`,
    added.length === 1,
    { how: "webdriver click on the New Window button", added },
  );
  return { label: added[0] ?? null, frontBefore };
}

// --- the Dashboard and the sheet -------------------------------------------------------------------

interface DashFacts {
  shown: boolean;
  machine: string | null;
  inTopRow: boolean;
  ssh: string | null;
  note: string | null;
  explorerRows: number;
  tmuxHeading: boolean;
  pickFolders: number;
}
async function dashFacts(): Promise<DashFacts> {
  return browser.execute(() => {
    const m = document.querySelector(
      '[data-testid="dashboard-machine"]',
    ) as HTMLElement | null;
    return {
      shown: document.querySelector(".dashboard-content") !== null,
      machine: m ? m.innerText.replace(/\s+/g, " ").trim() : null,
      inTopRow:
        document.querySelector(
          'header.dashboard-top [data-testid="dashboard-machine"]',
        ) !== null,
      ssh:
        (
          document.querySelector(
            '[data-testid="dashboard-machine"] .dashboard-machine-ssh',
          )?.textContent ?? ""
        ).trim() || null,
      note:
        (
          document.querySelector(
            ".dashboard-content p.error",
          ) as HTMLElement | null
        )?.innerText.trim() ?? null,
      explorerRows: document.querySelectorAll(".explorer-item").length,
      tmuxHeading: Array.from(
        document.querySelectorAll(".dashboard-content h2"),
      ).some((h) => /^\s*tmux\b/i.test(h.textContent ?? "")),
      pickFolders: document.querySelectorAll(
        ".dashboard-content button.pick-folder",
      ).length,
    };
  });
}

/** The bound Dashboard of `label` (G1 / G5): root none, `on <host>` in the top row with the ssh mark, no note. */
async function judgeBoundDashboard(
  gate: string,
  label: string,
  host: string,
): Promise<boolean> {
  const r = await rootOf(label);
  const rootOk = judge(
    gate,
    "the new window has no root (__test_list_windows)",
    r.found && r.root === null,
    r,
  );
  const d = await inWindow(label, () =>
    waitFor(
      () => dashFacts(),
      (v) => v.shown && v.machine !== null,
      20_000,
      500,
    ),
  );
  const ok = judge(
    gate,
    `the window shows the Dashboard with "on ${host}" and the ssh mark in its top row, no note, no Explorer`,
    d.value.shown &&
      d.value.inTopRow &&
      (d.value.machine ?? "").includes(`on ${host}`) &&
      d.value.ssh === "ssh" &&
      d.value.note === null &&
      d.value.explorerRows === 0,
    { ...d.value },
  );
  fact(
    gate,
    "the Dashboard has no tmux section heading (要件129 契約3; judged by the jsdom tests)",
    { tmuxHeading: d.value.tmuxHeading },
  );
  return rootOk && ok;
}

interface SheetFacts {
  open: boolean;
  title: string | null;
  path: string | null;
  rows: string[];
  selected: string[];
  busy: string | null;
  /** The sheet's one line (`.remote-folder-error`). Not named `error`: tauri-plugin-webdriver takes a returned
   * object's `error` key as the script's failure (the first run's G5 stopped on it). */
  alertLine: string | null;
  alertRaw: string | null;
  empty: string | null;
}
async function sheetFacts(): Promise<SheetFacts> {
  return browser.execute(
    (sheetSel, rowSel) => {
      const s = document.querySelector(sheetSel);
      const err = s?.querySelector(".remote-folder-error") as
        HTMLElement | null | undefined;
      return {
        open: s !== null,
        title:
          (
            s?.querySelector(".remote-folder-title")?.textContent ?? ""
          ).trim() || null,
        path:
          (
            s?.querySelector('[data-testid="remote-folder-path"]') as
              HTMLInputElement | null | undefined
          )?.value ?? null,
        rows: Array.from(s?.querySelectorAll(rowSel) ?? []).map(
          (r) => r.getAttribute("data-name") ?? "",
        ),
        selected: Array.from(
          s?.querySelectorAll(`${rowSel}[aria-selected="true"]`) ?? [],
        ).map((r) => r.getAttribute("data-name") ?? ""),
        busy:
          s
            ?.querySelector('[data-testid="remote-folder-list"]')
            ?.getAttribute("aria-busy") ?? null,
        alertLine: err ? err.innerText.trim() : null,
        alertRaw: err ? (err.textContent ?? "") : null,
        empty:
          (
            s?.querySelector(".remote-folder-empty")?.textContent ?? ""
          ).trim() || null,
      };
    },
    SHEET,
    ROW,
  );
}
/** Wait until the sheet shows `path` read (not busy). */
async function waitPath(want: string, timeout = 30_000) {
  return waitFor(
    () => sheetFacts(),
    (s) => s.path === want && s.busy === "false" && s.alertLine === null,
    timeout,
    300,
  );
}
/** The facts of a listing, with the names only when the folder is under the disposable home (never the user's). */
function safe(s: SheetFacts): Record<string, unknown> {
  return insideHome(s.path)
    ? { ...s }
    : {
        ...s,
        rows: `(${s.rows.length} names not recorded: not under the disposable home)`,
        path: s.path === null ? null : "(not under the disposable home)",
      };
}

async function pressSelectFolder(): Promise<void> {
  await browser.$(".dashboard-content button.pick-folder").click();
}

/** Double-click the row `name` (webdriver's double click, else a dblclick event); `how`. */
async function doubleClickRow(
  name: string,
  expectPath: string,
): Promise<string> {
  const sel = `${SHEET} ${ROW}[data-name="${name.replace(/"/g, '\\"')}"]`;
  try {
    await browser.$(sel).doubleClick();
    if ((await waitPath(expectPath, 8_000)).ok)
      return "webdriver double click on the row";
  } catch {
    /* fall through */
  }
  await browser.execute((s) => {
    const el = document.querySelector(s);
    el?.dispatchEvent(
      new MouseEvent("dblclick", {
        bubbles: true,
        cancelable: true,
        detail: 2,
      }),
    );
  }, sel);
  return "dblclick event on the row (the driver has no double click)";
}

/** A key on the sheet's list (webdriver keys when the list has the focus, else a keydown event on it); `how`. */
async function keyOnList(
  key: string,
  meta: boolean,
  done: () => Promise<boolean>,
): Promise<string> {
  if (!meta) {
    try {
      const focused = await browser.execute(
        (sheetSel) =>
          document.activeElement ===
          document.querySelector(
            `${sheetSel} [data-testid="remote-folder-list"]`,
          ),
        SHEET,
      );
      if (focused) {
        await browser.keys(key === "Enter" ? "Enter" : key);
        if (await done())
          return `webdriver key ${key} (the list had the focus)`;
      }
    } catch {
      /* fall through */
    }
  }
  await browser.execute(
    (sheetSel, k, m) => {
      const list = document.querySelector(
        `${sheetSel} [data-testid="remote-folder-list"]`,
      ) as HTMLElement | null;
      list?.focus();
      list?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: k,
          metaKey: m,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    SHEET,
    key,
    meta,
  );
  await done();
  return `keydown ${meta ? "Command + " : ""}${key} event on the list`;
}

/** Write `value` in the path field and press Return there (keydown events in the page); `how`. */
async function goByField(value: string): Promise<string> {
  await browser.execute(
    (sheetSel, v) => {
      const input = document.querySelector(
        `${sheetSel} [data-testid="remote-folder-path"]`,
      ) as HTMLInputElement | null;
      if (!input) return;
      input.focus();
      input.value = v;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    SHEET,
    value,
  );
  return "the field set in the page (input event) + a keydown Return event on it";
}

/** Write `value` in the path field WITHOUT pressing Return (an input event in the page): G7. */
async function writeFieldOnly(value: string): Promise<string> {
  await browser.execute(
    (sheetSel, v) => {
      const input = document.querySelector(
        `${sheetSel} [data-testid="remote-folder-path"]`,
      ) as HTMLInputElement | null;
      if (!input) return;
      input.focus();
      input.value = v;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    SHEET,
    value,
  );
  return "the field set in the page (input event), no Return";
}

interface FocusFacts {
  /** The focused element is in the sheet. */
  inSheet: boolean;
  /** No element has the focus (the body). */
  body: boolean;
  /** The focused element is inside an `inert` element (WebKit should never let the focus in there). */
  inInert: boolean;
  el: string;
}
/** Where the focus is now, against the remote folder sheet. */
async function focusFacts(): Promise<FocusFacts> {
  return browser.execute((sheetSel) => {
    const a = document.activeElement as HTMLElement | null;
    const sheet = document.querySelector(sheetSel);
    const body = a === null || a === document.body;
    const name = a
      ? `${a.tagName.toLowerCase()}${a.dataset.testid ? `[data-testid=${a.dataset.testid}]` : ""}${typeof a.className === "string" && a.className ? `.${a.className.trim().split(/\s+/).join(".")}` : ""}${a.getAttribute("aria-label") ? `[aria-label=${a.getAttribute("aria-label")}]` : ""}`
      : "null";
    return {
      inSheet: !!sheet && !!a && sheet.contains(a),
      body,
      inInert: !!a && a.closest("[inert]") !== null,
      el: name,
    };
  }, SHEET);
}

async function clickSheetButton(text: string): Promise<boolean> {
  return browser
    .execute(
      (sheetSel, t) => {
        const b = Array.from(
          document.querySelectorAll<HTMLButtonElement>(
            `${sheetSel} .remote-folder-footer button`,
          ),
        ).find((x) => (x.textContent ?? "").trim() === t);
        return b !== undefined && !b.disabled;
      },
      SHEET,
      text,
    )
    .then(async (ok) => {
      if (!ok) return false;
      const buttons = await browser.$$(`${SHEET} .remote-folder-footer button`);
      for (const b of buttons) {
        if ((await b.getText()).trim() === text) {
          await b.click();
          return true;
        }
      }
      return false;
    });
}

// --- the gates -------------------------------------------------------------------------------------

describe("要件129: the Dashboard bound to an ssh machine and its remote Select Folder… (device)", function () {
  this.timeout(600_000);
  let usable = false;
  let pid: number | null = null;
  let pinned = false;
  /** The window opened by vellis-e2e's New Window (G1〜G4). */
  let bound: string | null = null;
  /** The home as the sheet showed it (G2). */
  let shownHome: string | null = null;
  /** The folder shown before Open (G3 → G4). */
  let openPath: string | null = null;

  before(async function () {
    if (!DEVICE) return this.skip();
    if (screenLocked()) {
      environment("setup", "the screen is locked (CGSSessionScreenIsLocked)");
      return;
    }
    await switchTo(MAIN);
    pid = appPid();
    fact("setup", "the app", {
      pid,
      frontmost_pid: frontmostPid(),
      ssh_alias: SSH_ALIAS,
      ssh_home: SSH_HOME,
      dead_host: DEAD,
      folder: FOLDER,
    });
    const fx = path.join(SSH_HOME, FOLDER);
    const fixturesOk =
      SSH_HOME !== "" &&
      DEAD !== "" &&
      fs.existsSync(path.join(fx, "alpha", "inner129")) &&
      fs.existsSync(path.join(fx, "alpha", "readme129.md")) &&
      fs.existsSync(path.join(fx, ".hidden129")) &&
      fs.existsSync(path.join(SSH_HOME, ".hidden129"));
    if (
      !judge(
        "setup",
        "the fixtures are in the sshd home (p129/alpha/inner129, readme129.md, .hidden129) and the dead host is set",
        fixturesOk,
        { home: SSH_HOME, dead: DEAD },
      )
    )
      return;
    if (!(await openAgentsWindow())) return;
    const ready = await waitFor(
      () => readNotes(),
      (n) =>
        SSH_ALIAS in n &&
        n[SSH_ALIAS] === null &&
        /Can't connect/.test(n[DEAD] ?? ""),
      60_000,
      1_000,
    );
    usable = judge(
      "setup",
      "the headings are there: vellis-e2e read (no note, so its home is known), the dead host Can’t connect",
      ready.ok,
      { notes: ready.value },
    );
    await inWindow(AGENTS, () => shot("req129-agents-headings")).catch(
      () => undefined,
    );
  });

  it("G1: vellis-e2e’s New Window opens a Dashboard bound to it, in front; the pinned Agents window stays on top", async function () {
    if (!usable) return this.skip();
    const clickPin = async (want: boolean) => {
      await inWindow(AGENTS, () =>
        browser.$('[data-testid="agents-pin"]').click(),
      );
      return (
        await waitFor(
          () => winStates([AGENTS]),
          (s) => s[AGENTS]?.onTop === want,
          8_000,
          400,
        )
      ).ok;
    };
    try {
      const s0 = (await winStates([AGENTS]))[AGENTS];
      if (s0?.onTop === true) fact("G1", "Always on Top was already on", {});
      const normal0 =
        s0?.frame && pid !== null ? normalLevelWindowsAt(pid, s0.frame) : null;
      const levelReadable = normal0 === 1;
      fact(
        "G1",
        "before the pin: the Agents window among the app’s normal-level windows (cgwins, by its own frame)",
        { state: s0, normal: normal0, level_readable: levelReadable },
      );
      if (s0?.onTop !== true) {
        pinned = true;
        if (
          !judge(
            "G1",
            "setup: Always on Top is on (the pin; is_always_on_top)",
            await clickPin(true),
          )
        )
          return;
      }
      const p = await newWindowOf("G1", SSH_ALIAS);
      if (!p.label) return;
      bound = p.label;
      // Nothing is pressed in that window here; the trap is armed in G2, once the page shows the Dashboard.
      await judgeBoundDashboard("G1", bound, SSH_ALIAS);
      const r = await waitFor(
        () => winStates([bound!, AGENTS]),
        (s) => s[bound!]?.focused === true,
        8_000,
      );
      const front = frontmostPid();
      if (!r.ok && screenLocked()) {
        environment(
          "G1",
          "the screen is locked: whether the new window came to the front cannot be read",
          { states: r.value },
        );
      } else {
        judge(
          "G1",
          "the new window is the app’s key window (plugin:window|is_focused)",
          r.ok,
          { states: r.value },
        );
        if (front !== null && pid !== null)
          judge(
            "G1",
            "the build under test is the frontmost application (axtool frontmost)",
            front === pid,
            { frontmost_pid: front, app_pid: pid, before: p.frontBefore },
          );
        else
          fact("G1", "the frontmost application could not be read", {
            frontmost_pid: front,
            app_pid: pid,
          });
      }
      await pause(1_000);
      const s1 = await winStates([AGENTS, bound]);
      const a = s1[AGENTS];
      judge(
        "G1",
        "the Agents window is still always on top, shown and not minimised",
        a?.onTop === true && a.visible === true && a.minimized === false,
        { state: a },
      );
      if (levelReadable) {
        const n1 =
          a?.frame && pid !== null ? normalLevelWindowsAt(pid, a.frame) : null;
        const nNew =
          s1[bound]?.frame && pid !== null
            ? normalLevelWindowsAt(pid, s1[bound]!.frame!)
            : null;
        judge(
          "G1",
          "...and above the normal window level, where the new window is (the Agents window stays in front of it)",
          n1 === 0 && nNew === 1,
          { agents_normal: n1, new_window_normal: nNew },
        );
      } else {
        fact(
          "G1",
          "the window level could not be read from outside: judged by is_always_on_top only",
          { normal0 },
        );
      }
      await inWindow(bound, () => shot("req129-g1-bound-dashboard")).catch(
        () => undefined,
      );
    } finally {
      if (pinned) {
        const off = await clickPin(false).catch(() => false);
        pinned = !off;
        fact("G1", "Always on Top put back off", { done: off });
      }
    }
  });

  it("G2: Select Folder… opens the remote folder sheet at the home (no local dialog)", async function () {
    if (!usable || !bound) return this.skip();
    await inWindow(bound, async () => {
      if (!(await armTrap("G2"))) return;
      await pressSelectFolder();
      const opened = await waitFor(
        () => sheetFacts(),
        (s) => s.open,
        10_000,
      );
      let sawBusy = opened.value.busy === "true";
      const listed = await waitFor(
        async () => {
          const s = await sheetFacts();
          if (s.busy === "true") sawBusy = true;
          return s;
        },
        (s) =>
          s.open &&
          s.busy === "false" &&
          ((s.path !== null && s.path !== "") || s.alertLine !== null),
        40_000,
        200,
      );
      const s = listed.value;
      const seen = await trapSeen();
      await shot("req129-g2-sheet-home").catch(() => undefined);
      judge(
        "G2",
        "Select Folder… called no local dialog (no plugin:dialog|* at the IPC seam)",
        dialogCalls(seen).length === 0,
        { dialog_calls: dialogCalls(seen) },
      );
      if (!judge("G2", "the remote folder sheet opened", opened.ok)) return;
      judge(
        "G2",
        `its title is "Select Folder on ${SSH_ALIAS}"`,
        s.title === `Select Folder on ${SSH_ALIAS}`,
        { title: s.title },
      );
      fact(
        "G2",
        'the list showed the loading mark (aria-busy="true") while reading',
        { saw_busy: sawBusy },
      );
      if (
        !judge(
          "G2",
          "the first listing was read without an error line",
          s.alertLine === null && listed.ok,
          safe(s),
        )
      )
        return;
      const home = homeForms().find((h) => h === s.path);
      if (
        !judge(
          "G2",
          "it starts at the machine’s home: the path field is the sshd’s home",
          home !== undefined,
          {
            path: insideHome(s.path)
              ? s.path
              : "(not the disposable home: not recorded)",
            home_forms: homeForms(),
          },
        ) ||
        home === undefined
      )
        return;
      shownHome = home;
      const want = expectedFolders(home);
      judge(
        "G2",
        "it lists exactly the home’s folders that are not hidden, in name order ignoring case (read from the disk)",
        JSON.stringify(s.rows) === JSON.stringify(want),
        { rows: s.rows, want },
      );
      judge(
        "G2",
        `${FOLDER} is among them, and no hidden folder (.ssh, .config, .hidden129)`,
        s.rows.includes(FOLDER) && !s.rows.some((n) => n.startsWith(".")),
        { rows: s.rows },
      );
      const lists = seen.filter((x) => x.cmd === "list_remote_folders");
      judge(
        "G2",
        'the sheet asked list_remote_folders for "~" with the path only (no host from the page)',
        lists.length >= 1 &&
          JSON.stringify(lists[0]!.args) === JSON.stringify({ path: "~" }),
        { calls: lists.map((x) => x.args) },
      );
    });
  });

  it("G3: down by double-click / Return, up by the button / Command + Up, and by the path field", async function () {
    if (!usable || !bound || !shownHome) return this.skip();
    const home = shownHome;
    await inWindow(bound, async () => {
      const pPath = underShownHome(home, FOLDER);
      const pWant = expectedFolders(path.join(SSH_HOME, FOLDER));
      fact("G3", "the folders of p129 on the disk", { want: pWant });
      // Down by a double-click.
      let how = await doubleClickRow(FOLDER, pPath);
      let r = await waitPath(pPath);
      judge("G3", `a double-click on ${FOLDER} goes into it`, r.ok, {
        how,
        ...safe(r.value),
      });
      judge(
        "G3",
        `${FOLDER}: alpha, Beta, gamma — folders only, name order ignoring case, no .hidden129, no file129.md`,
        JSON.stringify(r.value.rows) ===
          JSON.stringify(["alpha", "Beta", "gamma"]) &&
          JSON.stringify(r.value.rows) === JSON.stringify(pWant),
        { rows: r.value.rows },
      );
      // 要件129 仕上げ(/security-review の指摘・契約4 の 1): a folder whose name has a bidi control is not listed.
      if (!fs.existsSync(path.join(SSH_HOME, FOLDER, BIDI_FOLDER)))
        environment(
          "G3",
          "the fixture folder evil<U+202E>gpj129 is not on the disk (run-gate-spec.sh req129); the bidi judgement is not made",
        );
      else
        judge(
          "G3",
          `${FOLDER}: the folder evil<U+202E>gpj129 (on the disk) is not listed — no row has a bidi control (要件129 仕上げ)`,
          r.ok &&
            !r.value.rows.includes(BIDI_FOLDER) &&
            !r.value.rows.some((n) => BIDI_CONTROL.test(n)),
          {
            rows: r.value.rows.map((n) =>
              n.replace(
                /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g,
                (c) => `<U+${c.charCodeAt(0).toString(16).toUpperCase()}>`,
              ),
            ),
          },
        );
      await shot("req129-g3-p129").catch(() => undefined);
      // Arrow Down selects the first row.
      how = await keyOnList(
        "ArrowDown",
        false,
        async () =>
          (
            await waitFor(
              () => sheetFacts(),
              (s) => s.selected.length === 1,
              2_000,
            )
          ).ok,
      );
      const sel = await sheetFacts();
      judge(
        "G3",
        "Arrow Down on the list selects the first row (alpha)",
        JSON.stringify(sel.selected) === JSON.stringify(["alpha"]),
        { how, selected: sel.selected },
      );
      // A click on alpha, then Return: into alpha.
      await browser.$(`${SHEET} ${ROW}[data-name="alpha"]`).click();
      const aPath = `${pPath}/alpha`;
      how = await keyOnList(
        "Enter",
        false,
        async () => (await waitPath(aPath, 4_000)).ok,
      );
      r = await waitPath(aPath);
      judge(
        "G3",
        "a click on alpha + Return goes into alpha (its folder inner129 only)",
        r.ok && JSON.stringify(r.value.rows) === JSON.stringify(["inner129"]),
        { how, ...safe(r.value) },
      );
      // Up by the button.
      await browser.$(`${SHEET} [data-testid="remote-folder-up"]`).click();
      r = await waitPath(pPath);
      judge("G3", `the up button goes back to ${FOLDER}`, r.ok, {
        how: "webdriver click on the up button",
        ...safe(r.value),
      });
      // Command + Up: the home.
      how = await keyOnList(
        "ArrowUp",
        true,
        async () => (await waitPath(home, 4_000)).ok,
      );
      r = await waitPath(home);
      judge("G3", "Command + Up goes up to the home", r.ok, {
        how,
        ...safe(r.value),
      });
      // The path field with ~: gamma (no folders).
      const gPath = `${pPath}/gamma`;
      how = await goByField(`~/${FOLDER}/gamma`);
      r = await waitPath(gPath);
      judge(
        "G3",
        `the path field "~/${FOLDER}/gamma" + Return goes there (~ = the home); no folders → "No folders"`,
        r.ok && r.value.rows.length === 0 && r.value.empty === "No folders",
        { how, ...safe(r.value) },
      );
      // The path field with an absolute path.
      how = await goByField(pPath);
      r = await waitPath(pPath);
      judge(
        "G3",
        "the path field with the absolute path of p129 + Return goes there",
        r.ok &&
          JSON.stringify(r.value.rows) ===
            JSON.stringify(["alpha", "Beta", "gamma"]),
        { how, ...safe(r.value) },
      );
      // Into alpha again for G4 (nothing selected there).
      how = await doubleClickRow("alpha", aPath);
      r = await waitPath(aPath);
      judge(
        "G3",
        "a double-click on alpha goes into alpha (for Open)",
        r.ok && r.value.selected.length === 0,
        { how, ...safe(r.value) },
      );
      if (r.ok) openPath = aPath;
      await shot("req129-g3-alpha").catch(() => undefined);
      const seen = await trapSeen();
      judge("G3", "still no local dialog", dialogCalls(seen).length === 0, {
        dialog_calls: dialogCalls(seen),
      });
    });
  });

  it("G4: Open switches the same window’s root to ssh://vellis-e2e<the folder>; the binding is gone", async function () {
    if (!usable || !bound || !openPath) return this.skip();
    const folder = openPath;
    const want = `ssh://${SSH_ALIAS}${folder}`;
    const handlesBefore = await browser.getWindowHandles();
    await inWindow(bound, async () => {
      const pressed = await clickSheetButton("Open");
      if (
        !judge(
          "G4",
          "Open is enabled and was pressed (webdriver click)",
          pressed,
        )
      )
        return;
      // The window's root as Rust holds it. `__test_list_windows` gives the root the window was OPENED with
      // (`initial_args.root`, null for this window for good), not the root it has now (the first run's G4 read it as
      // the root and saw null): it is kept as a fact only. Read instead: what Rust answered set_root (the root_uri it
      // adopted = WindowManager's root now), the title Rust gave the window for that root (set_root:
      // window_title_for_root), and the Explorer rows' URIs (title = URI) under it.
      const answered = await waitFor(
        async () =>
          (await trapSeen()).filter(
            (x) => x.cmd === "set_root" && x.answered !== undefined,
          ),
        (v) => v.length > 0,
        30_000,
        500,
      );
      const last = answered.value[answered.value.length - 1];
      judge(
        "G4",
        `Rust adopted the root ${want} (set_root answered ok with that root_uri)`,
        answered.ok &&
          last?.answered?.ok === true &&
          last.answered.rootUri === want,
        { answered: last?.answered ?? null, want },
      );
      const titleWant = `${folder.slice(folder.lastIndexOf("/") + 1)} \u2014 ssh: ${SSH_ALIAS}`;
      const title = await waitFor(
        () => windowTitle(bound!),
        (t) => t === titleWant,
        10_000,
        500,
      );
      judge(
        "G4",
        `the window is titled after that root by Rust ("${titleWant}", plugin:window|title)`,
        title.ok,
        { title: title.value, want: titleWant },
      );
      fact(
        "G4",
        "__test_list_windows (the root the window was opened with, not the root now)",
        await rootOf(bound!),
      );
      const shown = await waitFor(
        () =>
          browser.execute(() => ({
            sheet:
              document.querySelector('[data-testid="remote-folder-sheet"]') !==
              null,
            dashboard: document.querySelector(".dashboard-content") !== null,
            machine:
              document.querySelector('[data-testid="dashboard-machine"]') !==
              null,
            names: Array.from(
              document.querySelectorAll(".explorer-item .name"),
            ).map((n) => (n.textContent ?? "").trim()),
            uris: Array.from(
              document.querySelectorAll<HTMLElement>(".explorer-item"),
            ).map((n) => n.title),
          })),
        (v) =>
          !v.sheet &&
          !v.dashboard &&
          v.names.includes("inner129") &&
          v.names.includes("readme129.md"),
        30_000,
        500,
      );
      judge(
        "G4",
        "the sheet and the Dashboard are gone; the Explorer lists inner129 and readme129.md",
        shown.ok,
        shown.value,
      );
      judge(
        "G4",
        `the Explorer's rows are under that root (${want}/inner129, ${want}/readme129.md)`,
        shown.value.uris.includes(`${want}/inner129`) &&
          shown.value.uris.includes(`${want}/readme129.md`),
        { uris: shown.value.uris },
      );
      const seen = await trapSeen();
      const sets = seen.filter((x) => x.cmd === "set_root");
      judge(
        "G4",
        "set_root was asked for that URI (the Recent Folders row’s way)",
        sets.some((x) => (x.args as { uri?: string } | null)?.uri === want),
        { calls: sets.map((x) => x.args) },
      );
      judge(
        "G4",
        "no local dialog at any time in this window",
        dialogCalls(seen).length === 0,
        { dialog_calls: dialogCalls(seen) },
      );
      await shot("req129-g4-opened").catch(() => undefined);
      const refused = await invokeRaw<unknown>("list_remote_folders", {
        path: "~",
      });
      judge(
        "G4",
        `契約1 の 4: the window is no longer bound — list_remote_folders from it is refused ("${NOT_BOUND}")`,
        !refused.ok && (refused.message ?? "").includes(NOT_BOUND),
        refused,
      );
    });
    const handlesAfter = await browser.getWindowHandles();
    judge(
      "G4",
      "no window was opened or closed by Open (the same window)",
      handlesAfter.length === handlesBefore.length &&
        handlesAfter.includes(bound),
      { before: handlesBefore, after: handlesAfter },
    );
  });

  it("G5: a machine that cannot be reached — one line of English in the sheet, the sheet stays; Cancel / Escape close it", async function () {
    if (!usable) return this.skip();
    const p = await newWindowOf("G5", DEAD);
    if (!p.label) return;
    const dead = p.label;
    if (!(await judgeBoundDashboard("G5", dead, DEAD))) return;
    const title0 = await windowTitle(dead);
    fact("G5", "the window's title before (Rust)", { title: title0 });
    await inWindow(dead, async () => {
      if (!(await armTrap("G5"))) return;
      await pressSelectFolder();
      const r = await waitFor(
        () => sheetFacts(),
        (s) => s.open && s.alertLine !== null && s.busy === "false",
        60_000,
        300,
      );
      const s = r.value;
      await shot("req129-g5-cant-connect").catch(() => undefined);
      judge(
        "G5",
        `the sheet "Select Folder on ${DEAD}" opened`,
        s.open && s.title === `Select Folder on ${DEAD}`,
        { title: s.title },
      );
      const line = (s.alertRaw ?? "").trim();
      const cjk = [...line].some((c) => {
        const n = c.codePointAt(0) ?? 0;
        return (
          (n >= 0x3000 && n <= 0x9fff) ||
          (n >= 0xac00 && n <= 0xd7af) ||
          (n >= 0xff00 && n <= 0xffef)
        );
      });
      const control = [...line].some((c) => (c.codePointAt(0) ?? 0) < 0x20);
      const lines = await browser.execute((sheetSel) => {
        const el = document.querySelector(
          `${sheetSel} .remote-folder-error`,
        ) as HTMLElement | null;
        if (!el) return null;
        const lh =
          parseFloat(getComputedStyle(el).lineHeight) ||
          parseFloat(getComputedStyle(el).fontSize) * 1.2;
        return {
          height: el.getBoundingClientRect().height,
          lineHeight: lh,
          lines: Math.round(el.getBoundingClientRect().height / lh),
        };
      }, SHEET);
      judge(
        "G5",
        'it shows one line of English: "Could not open the folder: <reason>", no line break or control character, no CJK',
        r.ok && /^Could not open the folder: \S/.test(line) && !control && !cjk,
        { line: s.alertLine, raw: s.alertRaw },
      );
      fact(
        "G5",
        "the rendered height of the line (wrapping by width is allowed; the text is one line)",
        { lines },
      );
      judge(
        "G5",
        "the list is empty and no folder was shown",
        s.rows.length === 0,
        { rows: s.rows.length },
      );
      await pause(3_000);
      const still = await sheetFacts();
      judge(
        "G5",
        "the sheet is still open 3 s later, with the line",
        still.open && still.alertLine === s.alertLine,
        { open: still.open, line: still.alertLine },
      );
      judge(
        "G5",
        "the window is still there",
        (await browser.getWindowHandles()).includes(dead),
      );
      // Cancel.
      const cancelled = await clickSheetButton("Cancel");
      const closed = await waitFor(
        () => sheetFacts(),
        (x) => !x.open,
        5_000,
      );
      judge("G5", "Cancel closes the sheet", cancelled && closed.ok, {
        pressed: cancelled,
      });
      const d = await dashFacts();
      judge(
        "G5",
        "the Dashboard stays, still bound (on <host>)",
        d.shown && (d.machine ?? "").includes(`on ${DEAD}`),
        { ...d },
      );
      // Escape.
      await pressSelectFolder();
      const again = await waitFor(
        () => sheetFacts(),
        (x) => x.open,
        10_000,
      );
      if (judge("G5", "Select Folder… opens the sheet again", again.ok)) {
        let how = "webdriver key Escape";
        try {
          await browser.keys("Escape");
        } catch {
          how = "webdriver keys failed";
        }
        let gone = await waitFor(
          () => sheetFacts(),
          (x) => !x.open,
          3_000,
        );
        if (!gone.ok) {
          await browser.execute(() => {
            const t =
              (document.activeElement as HTMLElement | null) ?? document.body;
            t.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "Escape",
                bubbles: true,
                cancelable: true,
              }),
            );
          });
          how =
            "keydown Escape event on the focused element (webdriver keys did not close it)";
          gone = await waitFor(
            () => sheetFacts(),
            (x) => !x.open,
            3_000,
          );
        }
        judge("G5", "Escape closes the sheet", gone.ok, { how });
        const d2 = await dashFacts();
        judge(
          "G5",
          "after Escape the Dashboard is still shown in the window (Escape went to the sheet only)",
          d2.shown && (d2.machine ?? "").includes(`on ${DEAD}`),
          { ...d2 },
        );
      }
      const seen = await trapSeen();
      const title1 = await windowTitle(dead);
      const d3 = await dashFacts();
      judge(
        "G5",
        "the window still has no root: no set_root was asked, the Dashboard is still shown, the title Rust gave it is unchanged",
        !seen.some((x) => x.cmd === "set_root") &&
          d3.shown &&
          d3.explorerRows === 0 &&
          title1 === title0,
        {
          set_root: seen.filter((x) => x.cmd === "set_root"),
          shown: d3.shown,
          title_before: title0,
          title_after: title1,
        },
      );
      judge(
        "G5",
        "no local dialog in this window",
        dialogCalls(seen).length === 0,
        { dialog_calls: dialogCalls(seen) },
      );
    });
  });

  it("G6: a Dashboard with no binding (the window of Command + N) — Select Folder… is the local dialog, not the sheet", async function () {
    if (!usable) return this.skip();
    const before = new Set(await browser.getWindowHandles());
    const opened = await inWindow(MAIN, () =>
      invokeRaw<string>("new_window", {}),
    );
    fact(
      "G6",
      "new_window without a root from the document window (the Rust path of Command + N)",
      opened,
    );
    if (
      !judge(
        "G6",
        "setup: the window was opened",
        opened.ok && typeof opened.value === "string",
        opened,
      )
    )
      return;
    const label = opened.value!;
    await waitFor(
      () => browser.getWindowHandles(),
      (h) => h.includes(label) && !before.has(label),
      15_000,
    );
    await inWindow(label, async () => {
      const d = await waitFor(
        () => dashFacts(),
        (v) => v.shown,
        20_000,
        300,
      );
      judge(
        "G6",
        'the window shows the Dashboard with no "on <host>"',
        d.ok && d.value.machine === null,
        { ...d.value },
      );
      const r = await rootOf(label);
      judge(
        "G6",
        "it was opened with no root (__test_list_windows)",
        r.found && r.root === null,
        r,
      );
      const title0 = await windowTitle(label);
      // The trap is armed only now that the page shows the Dashboard (the first run put it in before the page had
      // loaded: it was lost with that document and the press was not seen — and was not answered by a trap).
      if (!(await armTrap("G6"))) return;
      await pressSelectFolder();
      const called = await waitFor(
        () => trapSeen(),
        (s) => s.some((x) => x.cmd === "plugin:dialog|open"),
        8_000,
      );
      const opens = called.value.filter((x) => x.cmd === "plugin:dialog|open");
      judge(
        "G6",
        'Select Folder… called the local folder dialog (plugin:dialog|open with directory: true; answered "cancelled" by the trap, no panel shown)',
        opens.length === 1 &&
          JSON.stringify(opens[0]!.args).includes('"directory":true'),
        { calls: called.value },
      );
      await pause(1_000);
      const s = await sheetFacts();
      judge("G6", "no remote folder sheet opened", !s.open, { open: s.open });
      const after = await trapSeen();
      judge(
        "G6",
        "no list_remote_folders was asked",
        !after.some((x) => x.cmd === "list_remote_folders"),
        { calls: after.map((x) => x.cmd) },
      );
      const title1 = await windowTitle(label);
      const d2 = await dashFacts();
      judge(
        "G6",
        "the cancelled dialog changed nothing: no set_root, the Dashboard still shown, the title Rust gave it unchanged",
        !after.some((x) => x.cmd === "set_root") &&
          d2.shown &&
          title1 === title0,
        { title_before: title0, title_after: title1, shown: d2.shown },
      );
      const refused = await invokeRaw<unknown>("list_remote_folders", {
        path: "~",
      });
      judge(
        "G6",
        `list_remote_folders from this window is refused ("${NOT_BOUND}")`,
        !refused.ok && (refused.message ?? "").includes(NOT_BOUND),
        refused,
      );
      await shot("req129-g6-unbound-dashboard").catch(() => undefined);
    });
  });

  // 要件129 仕上げの直し(2026-12-22・/code-review の指摘をオーケストレーターが直す側に決めた。req-129.md「判断の記録」):
  // 1 = パスの欄に書いて Return を押さずに Open → まず欄を読み、読めたら開く・読めなければ 1 行でシートに残る(失敗した文字列が
  //     欄に残っていても同じ)。2 = シートが開いている間、Tab・Shift + Tab のフォーカスは背後の Dashboard に出ない。
  it("G7: (仕上げ) Tab / Shift + Tab stay in the sheet; Open with the path field written (no Return) reads it first — unreadable: the sheet stays with one line; readable: that folder opens", async function () {
    if (!usable || !shownHome) return this.skip();
    const home = shownHome;
    const p = await newWindowOf("G7", SSH_ALIAS);
    if (!p.label) return;
    const win = p.label;
    if (!(await judgeBoundDashboard("G7", win, SSH_ALIAS))) return;
    await inWindow(win, async () => {
      if (!(await armTrap("G7"))) return;
      await pressSelectFolder();
      const r0 = await waitPath(home, 40_000);
      if (!judge("G7", "setup: the sheet opened at the home", r0.ok, safe(r0.value)))
        return;

      // --- 2: Tab / Shift + Tab (webdriver keys; judged only when they move the focus at all).
      for (const shift of [false, true]) {
        const keyName = shift ? "Shift + Tab" : "Tab";
        await browser.execute(
          (sheetSel) =>
            (
              document.querySelector(
                `${sheetSel} [data-testid="remote-folder-path"]`,
              ) as HTMLElement | null
            )?.focus(),
          SHEET,
        );
        const start = await focusFacts();
        const where: FocusFacts[] = [];
        let how = "webdriver keys";
        for (let i = 0; i < 12; i++) {
          try {
            await browser.keys(shift ? ["Shift", "Tab"] : ["Tab"]);
          } catch (e) {
            how = `webdriver keys failed: ${String(e)}`;
            break;
          }
          await pause(150);
          where.push(await focusFacts());
        }
        const moved = where.some((w) => w.el !== start.el);
        if (!moved) {
          environment(
            "G7",
            `${keyName} by webdriver keys did not move the focus at all (the driver's keys may not reach WebKit's focus navigation): not judged here (the jsdom tests hold it)`,
            { how, start, where },
          );
          continue;
        }
        const escaped = where.filter((w) => !w.inSheet && !w.body);
        judge(
          "G7",
          `${keyName} ×12 from the path field: the focus never goes behind the sheet (to the Dashboard's rows and buttons)`,
          escaped.length === 0,
          { how, start, where, escaped },
        );
        fact("G7", `${keyName}: the focus landed inside an inert element`, {
          count: where.filter((w) => w.inInert).length,
        });
      }
      const afterTabs = await sheetFacts();
      if (
        !judge(
          "G7",
          "after the Tabs the sheet is still open at the home (nothing behind it was opened)",
          afterTabs.open && afterTabs.path === home,
          safe(afterTabs),
        )
      )
        return;

      // --- 1: a folder that cannot be read, written without Return, then Open.
      const missing = underShownHome(home, `${FOLDER}/no-such-129`);
      const missingDir = path.join(SSH_HOME, FOLDER, "no-such-129");
      if (fs.existsSync(missingDir)) {
        environment("G7", "the folder that should not exist is on the disk", {
          missingDir,
        });
        return;
      }
      let how = await writeFieldOnly(missing);
      let mark = (await trapSeen()).length;
      let pressed = await clickSheetButton("Open");
      let r = await waitFor(
        () => sheetFacts(),
        (s) => !s.open || (s.alertLine !== null && s.busy === "false"),
        30_000,
        300,
      );
      let seen = (await trapSeen()).slice(mark);
      const readMissing = (list: TrapSeen[]) =>
        list.filter(
          (x) =>
            x.cmd === "list_remote_folders" &&
            JSON.stringify(x.args) === JSON.stringify({ path: missing }),
        );
      judge(
        "G7",
        "Open with the path field written (no Return) reads the field first: list_remote_folders { path: <the field> }",
        pressed && readMissing(seen).length === 1,
        { how, calls: seen.map((x) => ({ cmd: x.cmd, args: x.args })) },
      );
      const stays =
        r.value.open &&
        /^Could not open the folder: \S/.test(r.value.alertLine ?? "") &&
        !seen.some((x) => x.cmd === "set_root");
      judge(
        "G7",
        "it cannot be read: the sheet stays with one line (Could not open the folder: …) and nothing is opened (no set_root)",
        stays,
        { ...safe(r.value), set_root: seen.filter((x) => x.cmd === "set_root") },
      );
      await shot("req129-g7-unreadable").catch(() => undefined);
      if (!stays) return;

      // --- 1 (the failed text left in the field): Open again reads it again and stays.
      judge(
        "G7",
        "the failed text is still in the path field",
        r.value.path === missing,
        { path: r.value.path },
      );
      mark = (await trapSeen()).length;
      pressed = await clickSheetButton("Open");
      await pause(500);
      r = await waitFor(
        () => sheetFacts(),
        (s) => !s.open || (s.alertLine !== null && s.busy === "false"),
        30_000,
        300,
      );
      seen = (await trapSeen()).slice(mark);
      judge(
        "G7",
        "Open again with the failed text left: it is read again (not the folder read before) and the sheet stays; no set_root",
        pressed &&
          readMissing(seen).length === 1 &&
          r.value.open &&
          r.value.alertLine !== null &&
          !seen.some((x) => x.cmd === "set_root"),
        { ...safe(r.value), calls: seen.map((x) => ({ cmd: x.cmd, args: x.args })) },
      );
      if (!r.value.open) return;

      // --- 1: a folder that can be read, written with ~ and without Return, then Open: that folder is the root.
      const gPath = underShownHome(home, `${FOLDER}/gamma`);
      const want = `ssh://${SSH_ALIAS}${gPath}`;
      how = await writeFieldOnly(`~/${FOLDER}/gamma`);
      mark = (await trapSeen()).length;
      pressed = await clickSheetButton("Open");
      const answered = await waitFor(
        async () =>
          (await trapSeen())
            .slice(mark)
            .filter((x) => x.cmd === "set_root" && x.answered !== undefined),
        (v) => v.length > 0,
        30_000,
        500,
      );
      seen = (await trapSeen()).slice(mark);
      const readAt = seen.findIndex(
        (x) =>
          x.cmd === "list_remote_folders" &&
          JSON.stringify(x.args) ===
            JSON.stringify({ path: `~/${FOLDER}/gamma` }),
      );
      const setAt = seen.findIndex((x) => x.cmd === "set_root");
      judge(
        "G7",
        `Open with "~/${FOLDER}/gamma" written (no Return): the field is read first (as written), then set_root`,
        pressed && readAt >= 0 && setAt > readAt,
        { how, calls: seen.map((x) => ({ cmd: x.cmd, args: x.args })) },
      );
      const last = answered.value[answered.value.length - 1];
      judge(
        "G7",
        `Rust adopted the root of the field's folder ${want} (not the home shown before)`,
        answered.ok &&
          last?.answered?.ok === true &&
          last.answered.rootUri === want,
        { answered: last?.answered ?? null, want },
      );
      const gone = await waitFor(
        () =>
          browser.execute(() => ({
            sheet:
              document.querySelector('[data-testid="remote-folder-sheet"]') !==
              null,
            dashboard: document.querySelector(".dashboard-content") !== null,
          })),
        (v) => !v.sheet && !v.dashboard,
        20_000,
        500,
      );
      judge("G7", "the sheet and the Dashboard are gone", gone.ok, gone.value);
      const all = await trapSeen();
      judge("G7", "no local dialog in this window", dialogCalls(all).length === 0, {
        dialog_calls: dialogCalls(all),
      });
      await shot("req129-g7-opened").catch(() => undefined);
    });
  });

  it("R: list_remote_folders from the document window is refused", async function () {
    if (!usable) return this.skip();
    const r = await inWindow(MAIN, () =>
      invokeRaw<unknown>("list_remote_folders", { path: "~" }),
    );
    judge(
      "R",
      "refused (not bound / not available in this window); nothing listed",
      !r.ok && r.value === null,
      r,
    );
  });

  it("verdict", function () {
    if (!DEVICE) return this.skip();
    fact("verdict", "failures", { fails });
    if (!usable)
      throw new Error(
        "req129: the gate could not run (see the setup / environment rows)",
      );
    if (fails.length > 0)
      throw new Error(
        `req129: ${fails.length} judgement(s) failed:\n${fails.join("\n")}`,
      );
  });
});
