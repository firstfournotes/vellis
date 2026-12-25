/**
 * 要件111(Sessions のパネル)ステージ1 仕上げの見直し(コミット a6c6fa41 への /code-review・/security-review・/verify の指摘)の
 * 受け入れテスト — 部品 `SessionsPanel.svelte` の側(component プロジェクト・JSDOM。docs/requirements/req-111.md 契約6 (h)・10・
 * 要件95 契約4 の 5・要件108 契約7)。Rust の側は src-tauri/tests/acceptance_req111c.rs、ページの配線は
 * src/lib/layout/sessions-panel.page-wiring.req111-review.acceptance.test.ts。
 *
 * - P5(tmux が無いと Show All が灰色): 契約6 (h)・10 — tmux が無くても Show All は押せる(tmux の外のエージェントの行を Show All で出せる)
 * - P7(一覧の知らせのたびに、前面でない窓でも tmux_list を読む。要件95 契約4 の 5「前面でないあいだは取り直さない」の回帰):
 *   AGENTS_SNAPSHOT_EVENT で tmux_list も読むのは `active && windowFocused` のときだけ。それ以外は agent_panel_list だけか、何もしない。
 *   TMUX_SESSION_RENAMED_EVENT・TMUX_PANES_RETITLED_EVENT(#1073)は今のまま、前面でなくても 2 つの一覧を読む
 * - P9(実機: ssh の root の窓で、最初に agent_panel_list を 29〜40 ms の間に 2 回出す。要件108 契約7「ssh の root では重ねない」の違反):
 *   ssh の root の窓では、パネルの読み(agent_panel_list → tmux_list)が答えていないうちに、次の読みを始めない。root が替わった
 *   (`''`・null・手元の root・同じマシンの別の ssh の root から)ときも、前の root の読みが答えるまで待つ。前の root の答えは出さない。
 *   別のマシンの ssh の root から替わったときは今のまま待たずにすぐ読む(SessionsPanel.tmux-req108.wiring.test.ts の
 *   「ssh://A の読みの途中で ssh://B に替えたら、途中の印を戻してすぐ B を読み…」= d4569461 のレビュー指摘 1・2 の決まりを守る)
 *
 * ## P9 の原因の見当(test-writer 2026-12-19。コードを読んだだけ)
 * `windowState.root` は起動のときに `''`(src/stores/window-state.svelte.ts `root = $state<string>('')`)で、パネルは root `''` の
 * まま 1 回読む(`sshRoot` は偽=重ねない決まりの外)。そのあと `applyRoot('ssh://…')` で root が替わると、root の $effect が
 * `forgetRoot()` を呼び、`reading = false`・`generation++` にしてから `refresh()` する。前の読み(root `''` のときの agent_panel_list)
 * はまだ Rust で走っている(Rust は窓の今の root=ssh で読む)ので、同じマシンに 2 本が重なる。実機の記録
 * (/private/tmp/vverify111/out-issue1021/issue1021-report.jsonl: n0 start 255 ms・n1 start 295 ms・両方の agent_end 598 ms・
 * n0 の tmux_list は無い=捨てられた読み)と合う。ssh の root から別の ssh の root へ替わったときも同じ(forgetRoot が reading を戻す)。
 *
 * ## implementer への指示(字面で縛るもの)
 * - testid・props・外に出す関数は今のまま(`tmux-show-all`・`tmux-notice`・`tmux-row-{id}`・`agents-row-{key}`・`refreshSessions()`・
 *   `openLaunchMenu()`・`tabAttached()`)
 * - P5: `tmux-show-all` の `disabled` は tmux の有無で決めない(ssh の root の窓では今のまま出さない)
 * - P7: AGENTS_SNAPSHOT_EVENT の受け手は、`active && windowFocused` のときだけ 2 つの一覧を読む(`refresh()`)。それ以外は
 *   agent_panel_list だけ読むか、何もしない(どちらでもよい)。ssh の root では今のまま何もしない
 * - P9: ssh の root の窓では、前の読み(ssh でない root のもの・同じマシンの ssh の root のもの)が答えていなければ、新しい読みを
 *   始めない(答えた直後に 1 回)。前の root が別のマシンの ssh の root なら今のまま待たない。
 *   作り方は任せる(例: 走っている読みの Promise を持ち、forgetRoot で `reading` を戻さずに「答えたら新しい root で 1 回読む」を立てる)。
 *   root `''`・null のときに読まない、も加えてよい(このテストはどちらでも通る)
 *
 * ## 赤の源
 * - P5: `disabled={tmuxMissing}`
 * - P7: 知らせの受け手が `windowFocused` を見ずに `refresh()`(tmux_list も読む)
 * - P9: forgetRoot が走っている読みを忘れる(`reading = false`)ので、root が替わった直後に 2 本目が始まる
 * 最初から緑の見張り: P7 の「前面で表なら 2 つとも読む」・P9 の「root が替わらない組み合わせ」(#1021 の直しが守っている)
 *
 * ## 判断の記録(test-writer 2026-12-19)
 * - P9 の「同時に 1 本」は、agent_panel_list と tmux_list を合わせて、答えていない呼び出しの数で数える(1 回の読みは 2 つを順に呼ぶ
 *   ので、2 本の読みが重なれば 2 になる)。前の root の読みも数える(Rust では窓の今の root で読むので、同じマシンに重なる)
 * - P9 で root が替わったあとの新しい root の読みは「前の読みが答えたら 1 回」。手元の root から替わった場合の数(agent_panel_list
 *   2 回・tmux_list 1 回)を固定する。root `''`・null からは、読まない作りも許すので数は縛らない
 * - P9 で待つのは、前の読みが同じマシンに重なりうるときだけ(前の root が ssh でない=Rust はその時の窓の root で読むので、
 *   起動の直後は ssh のマシンを読んでいる・同じホストの ssh の root)。別のホストの ssh の root からは、既存のテスト
 *   (tmux-req108「すぐ B を読み」)の決まりどおり待たない。ホストの比べ方は Rust の root_ssh_host と同じ(利用者・ポートを含めた
 *   `user@host:port` の字で比べてよい。このテストでは user・port まで同じ/違うの 2 つだけを使う)
 * - P7 の「前面でない」は、windowFocused 偽(active 真)と、active 偽(windowFocused 真)の 2 つ
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string; name: string };
type TmuxRow = {
	id: string;
	name: string;
	title: string | null;
	folder: string;
	opened: 'here' | 'elsewhere' | 'none';
	activity: number;
	age: string;
	path?: string;
	agents?: AnyRow[];
};
type TmuxListing = {
	available: boolean;
	remote: boolean;
	defaultName: string;
	rows: TmuxRow[];
	host?: string;
	home?: string;
};

const NOW = 1_796_800_000_000;

function agent(key: string, origin: Record<string, unknown>, cwd: string): AnyRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: `agent-${key}`,
		cwd,
		session_id: null,
		pid: Number(key.replace(/\D/g, '')) || 1,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
	};
}

function tmuxRow(id: string, name: string): TmuxRow {
	return { id, name, title: 'zsh', folder: '.', opened: 'none', activity: 1000, age: '3 min ago', path: '/somewhere' };
}

/** この Mac の root(vellis)の Background と、Show All でだけ出る別のフォルダの Background。 */
const BG_HERE = agent('pid:45898', { place: 'background', tty: null }, '~/work/vellis');
const BG_ELSEWHERE = agent('pid:51234', { place: 'background', tty: null }, '~/work/other');

const LOCAL_ROOT = 'file:///Users/someone/work/vellis';
const SSH_HOST = 'alice@nas:2222';
const SSH_ROOT = `ssh://${SSH_HOST}/home/alice/notes`;
const SSH_ROOT_OTHER_PATH = `ssh://${SSH_HOST}/home/alice/other`;
const SSH_ROOT_OTHER_HOST = 'ssh://bob@build/srv/proj';

function localAgents(rows: AnyRow[] = [BG_HERE]): Record<string, unknown> {
	return {
		rows,
		rootDisplay: '~/work/vellis',
		home: '/Users/someone',
		remote: false,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'vellis',
		worktrees: {},
	};
}
function localTmux(): TmuxListing {
	return { available: true, remote: false, defaultName: 'vellis', rows: [tmuxRow('$1', 'vellis')] };
}
function sshAgents(): Record<string, unknown> {
	return { ...localAgents([]), rootDisplay: '~/notes', home: '/home/alice', remote: true, defaultName: 'notes' };
}
function sshTmux(host = SSH_HOST): TmuxListing {
	return { available: true, remote: true, host, home: '/home/alice', defaultName: 'notes-2', rows: [tmuxRow('$7', 'notes')] };
}

let agentsAnswer: (args: Record<string, unknown> | undefined) => Record<string, unknown> | undefined;
let tmuxAnswer: () => TmuxListing;
/** 真の間、その呼び出しは答えを止めておく(answer は呼ばれたときの値で決まる)。 */
let holdAgents = false;
let holdTmux = false;
const held: Array<{ cmd: string; release: () => void }> = [];
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
/** 答えていないパネルの読みの呼び出し(agent_panel_list と tmux_list)の数と、その最大。 */
let inFlight = 0;
let maxInFlight = 0;

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list' || cmd === 'tmux_list') {
		inFlight += 1;
		maxInFlight = Math.max(maxInFlight, inFlight);
		// 呼ばれたときの答え(あとで root が替わっても、前の root の答えのまま)。
		const answer = JSON.parse(JSON.stringify(cmd === 'agent_panel_list' ? (agentsAnswer(args) ?? null) : tmuxAnswer())) as unknown;
		const done = () => {
			inFlight -= 1;
			return answer ?? undefined;
		};
		if ((cmd === 'agent_panel_list' && holdAgents) || (cmd === 'tmux_list' && holdTmux)) {
			return new Promise((resolve) => held.push({ cmd, release: () => resolve(done()) }));
		}
		return done();
	}
	if (cmd === 'agent_panel_set_shown') return null;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: vi.fn(async () => 'Cancel'),
	ask: vi.fn(async () => true),
	confirm: vi.fn(async () => true),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
const fakeListen = async (event: string, cb: (event: { payload: unknown }) => void) => {
	handlers.set(event, [...(handlers.get(event) ?? []), cb]);
	return () => handlers.set(event, (handlers.get(event) ?? []).filter((h) => h !== cb));
};
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)) }));

import SessionsPanel from './SessionsPanel.svelte';
import { AGENTS_SNAPSHOT_EVENT } from '$lib/agents/snapshot';
import { TMUX_NOT_INSTALLED_MESSAGE, TMUX_PANES_RETITLED_EVENT, TMUX_SESSION_RENAMED_EVENT } from '$lib/tmux-panel';

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);

type Props = {
	rootUri: string | null;
	active: boolean;
	windowFocused: boolean;
	onOpenTmux: ReturnType<typeof vi.fn>;
	onOpenAttach: ReturnType<typeof vi.fn>;
	onCreate: ReturnType<typeof vi.fn>;
};

function mount(over: Partial<Props> = {}) {
	const props: Props = { rootUri: LOCAL_ROOT, active: true, windowFocused: false, onOpenTmux: vi.fn(), onOpenAttach: vi.fn(), onCreate: vi.fn(), ...over };
	const result = render(SessionsPanel, { props: props as never });
	const api = result.component as unknown as { refreshSessions: () => void; openLaunchMenu: () => void; tabAttached: () => void };
	/** props を替えて渡し直す(変えない props もそのまま渡す)。 */
	const set = async (next: Partial<Props>) => {
		Object.assign(props, next);
		await result.rerender({ ...props } as never);
		await flush();
	};
	return { ...result, props, api, set };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

/** 偽の時計のまま、マイクロタスクと 0 秒のタイマーを流し切る。 */
async function flush() {
	for (let i = 0; i < 6; i++) {
		await vi.advanceTimersByTimeAsync(0);
		await settled();
	}
}

/** 止めてある呼び出しを 1 つずつ答えさせ、止めるのをやめる(答えた後の読みも止めない)。 */
async function releaseEverything() {
	holdAgents = false;
	holdTmux = false;
	for (let guard = 0; guard < 20 && held.length > 0; guard++) {
		held.shift()!.release();
		await flush();
	}
	await flush();
}

function emit(event: string, payload: unknown = {}) {
	for (const h of handlers.get(event) ?? []) h({ payload });
}

beforeEach(() => {
	vi.useFakeTimers();
	agentsAnswer = () => localAgents();
	tmuxAnswer = () => localTmux();
	holdAgents = false;
	holdTmux = false;
	held.length = 0;
	calls.length = 0;
	inFlight = 0;
	maxInFlight = 0;
	invoke.mockClear();
	handlers.clear();
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// P5: tmux が無くても Show All は押せる(契約6 (h)・10)
// ---------------------------------------------------------------------------

describe('P5 契約6 (h)・10: tmux が無くても Show All は押せて、tmux の外のエージェントの行を Show All で出せる', () => {
	it('tmux_list が available=false → tmux-notice は出るが、Show All は灰色でない。入れると agent_panel_list { showAll: true } で別のフォルダの Background の行が出る', async () => {
		tmuxAnswer = () => ({ available: false, remote: false, defaultName: 'vellis', rows: [] });
		agentsAnswer = (args) => localAgents(args?.showAll === true ? [BG_HERE, BG_ELSEWHERE] : [BG_HERE]);
		mount();
		await flush();
		expect(screen.getByTestId('tmux-notice').textContent).toContain(TMUX_NOT_INSTALLED_MESSAGE);
		expect(screen.getByTestId('agents-row-pid:45898'), 'the agents outside tmux are listed').toBeTruthy();
		expect(screen.queryByTestId('agents-row-pid:51234'), 'another folder’s Background only with Show All').toBeNull();
		const box = screen.getByTestId('tmux-show-all') as HTMLInputElement;
		expect(box.disabled, 'Show All is not greyed without tmux (contract 6 (h): it works for every kind)').toBe(false);

		const before = calls.length;
		await fireEvent.click(box);
		await flush();
		const after = calls.slice(before);
		expect(after.find((c) => c.cmd === 'agent_panel_list')?.args, 'Show All asks every agent of this Mac').toEqual({ showAll: true });
		expect(screen.getByTestId('agents-row-pid:51234'), 'the Background of another folder is listed with Show All').toBeTruthy();
		expect((screen.getByTestId('tmux-show-all') as HTMLInputElement).checked).toBe(true);
		expect(screen.getByTestId('tmux-notice').textContent, 'the tmux line stays').toContain(TMUX_NOT_INSTALLED_MESSAGE);
	});
});

// ---------------------------------------------------------------------------
// P7: AGENTS_SNAPSHOT_EVENT で tmux_list も読むのは、表に出ていて窓が前面のときだけ(要件95 契約4 の 5)
// ---------------------------------------------------------------------------

describe('P7 要件95 契約4 の 5: AGENTS_SNAPSHOT_EVENT で tmux_list も読むのは active && windowFocused のときだけ', () => {
	for (const [label, over] of [
		['窓が前面でない(windowFocused 偽・active 真)', { active: true, windowFocused: false }],
		['パネルが表に出ていない(active 偽・windowFocused 真)', { active: false, windowFocused: true }],
	] as const) {
		it(`${label}: 知らせを 3 回受けても tmux_list は読まない(agent_panel_list だけか、何も読まない)`, async () => {
			mount(over);
			await flush();
			await vi.waitFor(() => expect((handlers.get(AGENTS_SNAPSHOT_EVENT) ?? []).length).toBeGreaterThan(0));
			const tmuxBefore = of('tmux_list').length;
			expect(tmuxBefore, 'the first read (when the panel comes) is made').toBe(1);
			for (let i = 0; i < 3; i++) {
				emit(AGENTS_SNAPSHOT_EVENT, { machines: [] });
				await flush();
			}
			expect(of('tmux_list'), 'no tmux_list while the window is not in front (or the panel hidden)').toHaveLength(tmuxBefore);
			for (const c of of('agent_panel_list')) expect([undefined, { showAll: false }]).toContainEqual(c.args);
		});
	}

	it('見張り: 表に出ていて窓が前面 → 知らせのたびに agent_panel_list と tmux_list を 1 回ずつ(時計は進めない)', async () => {
		const { set } = mount({ windowFocused: false });
		await flush();
		await set({ windowFocused: true });
		await vi.waitFor(() => expect((handlers.get(AGENTS_SNAPSHOT_EVENT) ?? []).length).toBeGreaterThan(0));
		const agentsBefore = of('agent_panel_list').length;
		const tmuxBefore = of('tmux_list').length;
		emit(AGENTS_SNAPSHOT_EVENT, { machines: [] });
		await flush();
		expect(of('agent_panel_list')).toHaveLength(agentsBefore + 1);
		expect(of('tmux_list')).toHaveLength(tmuxBefore + 1);
	});

	it('前面でない間に知らせが来ても、前面に戻ったら 1 回読む(今のまま)', async () => {
		const { set } = mount({ windowFocused: false });
		await flush();
		await vi.waitFor(() => expect((handlers.get(AGENTS_SNAPSHOT_EVENT) ?? []).length).toBeGreaterThan(0));
		emit(AGENTS_SNAPSHOT_EVENT, { machines: [] });
		await flush();
		const tmuxBefore = of('tmux_list').length;
		await set({ windowFocused: true });
		expect(of('tmux_list'), 'coming back to the front reads at once').toHaveLength(tmuxBefore + 1);
	});

	it('見張り(#1073): 名前の変更・題の変更の知らせは、前面でなくても 2 つの一覧を読む(今のまま)', async () => {
		mount({ windowFocused: false });
		await flush();
		for (const event of [TMUX_SESSION_RENAMED_EVENT, TMUX_PANES_RETITLED_EVENT]) {
			await vi.waitFor(() => expect((handlers.get(event) ?? []).length).toBeGreaterThan(0));
			const tmuxBefore = of('tmux_list').length;
			emit(event, event === TMUX_SESSION_RENAMED_EVENT ? { from: 'vellis', to: 'work' } : {});
			await flush();
			expect(of('tmux_list'), event).toHaveLength(tmuxBefore + 1);
		}
	});
});

// ---------------------------------------------------------------------------
// P9: ssh の root の窓では、パネルの読みを重ねない(要件108 契約7)。root が替わったときも
// ---------------------------------------------------------------------------

describe('P9 要件108 契約7: ssh の root の窓では、前の読みが答えるまで次の読みを始めない(root が替わったときも)', () => {
	for (const [label, start] of [
		["起動の直後(root ''。windowState.root の初めの値)", ''],
		['root の無い窓(null)', null],
		['手元の root', LOCAL_ROOT],
	] as const) {
		it(`${label} の読みが答える前に ssh の root に替わる → 2 本目を始めない。答えたら ssh の root で読み、前の root の行は出さない`, async () => {
			holdAgents = true;
			const { set } = mount({ rootUri: start, windowFocused: true });
			await flush();
			const firstReads = of('agent_panel_list').length;
			expect(firstReads, 'at most one read before the root comes').toBeLessThanOrEqual(1);

			agentsAnswer = () => sshAgents();
			tmuxAnswer = () => sshTmux();
			await set({ rootUri: SSH_ROOT });
			expect(maxInFlight, 'never two reads of the panel on their way at once (the old root’s read is still on its way)').toBeLessThanOrEqual(1);
			await vi.advanceTimersByTimeAsync(5_000);
			await flush();
			expect(maxInFlight, '… nor after a 5 s tick').toBeLessThanOrEqual(1);

			await releaseEverything();
			expect(maxInFlight, 'one at a time to the end').toBeLessThanOrEqual(1);
			expect(screen.getByTestId('tmux-row-$7'), 'the ssh root’s session is listed').toBeTruthy();
			expect(screen.queryByTestId('tmux-row-$1'), 'the old root’s rows are never shown in the ssh root').toBeNull();
			expect(screen.queryByTestId('agents-row-pid:45898')).toBeNull();
			expect(of('tmux_list').at(-1), 'the last tmux_list is the ssh root’s (no Show All there)').toMatchObject({ args: { showAll: false } });
			if (start === LOCAL_ROOT) {
				expect(of('agent_panel_list'), 'the local read (dropped) and one read of the ssh root').toHaveLength(2);
				expect(of('tmux_list'), 'the dropped read asks no tmux_list; the ssh root’s read asks one').toHaveLength(1);
			}
		});
	}

	it('ssh の root の読みが答える前に同じマシンの別の root に替わる → 2 本目を始めない。答えたら新しい root で 1 回読む', async () => {
		agentsAnswer = () => sshAgents();
		tmuxAnswer = () => sshTmux();
		holdAgents = true;
		const { set } = mount({ rootUri: SSH_ROOT, windowFocused: true });
		await flush();
		expect(of('agent_panel_list')).toHaveLength(1);
		tmuxAnswer = () => ({ ...sshTmux(), rows: [tmuxRow('$9', 'other')] });
		await set({ rootUri: SSH_ROOT_OTHER_PATH });
		expect(maxInFlight, 'the first root’s read (the same machine) is still on its way: no second one').toBeLessThanOrEqual(1);
		expect(of('agent_panel_list'), 'no read of the new root yet').toHaveLength(1);
		await releaseEverything();
		expect(maxInFlight).toBeLessThanOrEqual(1);
		expect(of('agent_panel_list'), 'one read of the new root right after the old one answered').toHaveLength(2);
		expect(of('tmux_list'), 'the old read was dropped before its tmux_list').toHaveLength(1);
		expect(screen.getByTestId('tmux-row-$9'), 'the new root’s session').toBeTruthy();
		expect(screen.queryByTestId('tmux-row-$7')).toBeNull();
	});

	// 見張り(今のまま。tmux-req108 の「ssh://A の読みの途中で ssh://B に替えたら、途中の印を戻してすぐ B を読み…」と同じ決まり):
	// 別のマシンの ssh の root へ替わったときは、前のマシンの読みを待たずにすぐ読む(重なるのは別のマシンどうし)。
	it('見張り: ssh の root の読みが答える前に別のマシンの ssh の root に替わる → 待たずにすぐ新しい root を読み、前の root の答えは出さない', async () => {
		agentsAnswer = () => sshAgents();
		tmuxAnswer = () => sshTmux();
		holdAgents = true;
		const { set } = mount({ rootUri: SSH_ROOT, windowFocused: true });
		await flush();
		expect(of('agent_panel_list')).toHaveLength(1);
		tmuxAnswer = () => ({ ...sshTmux('bob@build'), rows: [tmuxRow('$9', 'other')] });
		await set({ rootUri: SSH_ROOT_OTHER_HOST });
		expect(of('agent_panel_list'), 'another machine is read at once').toHaveLength(2);
		await releaseEverything();
		expect(screen.getByTestId('tmux-row-$9')).toBeTruthy();
		expect(screen.queryByTestId('tmux-row-$7')).toBeNull();
	});

	it('見張り: root が替わらない組み合わせ(前面の出入り・隠す・New Session… の控え・refreshSessions・tabAttached・知らせ・5 秒の刻み)でも、答えていない読みは 1 本まで', async () => {
		agentsAnswer = () => sshAgents();
		tmuxAnswer = () => sshTmux();
		holdAgents = true;
		holdTmux = true;
		const { set, api } = mount({ rootUri: SSH_ROOT, windowFocused: true });
		await flush();
		for (let round = 0; round < 3; round++) {
			api.openLaunchMenu();
			api.refreshSessions();
			api.tabAttached();
			await set({ windowFocused: false });
			await set({ windowFocused: true });
			await set({ active: false });
			await set({ active: true });
			await set({ rootUri: SSH_ROOT });
			for (const event of [AGENTS_SNAPSHOT_EVENT, TMUX_SESSION_RENAMED_EVENT, TMUX_PANES_RETITLED_EVENT]) emit(event, {});
			await vi.advanceTimersByTimeAsync(5_000 * 2);
			await flush();
			expect(maxInFlight, `round ${round}: at most one read at a time`).toBeLessThanOrEqual(1);
			// 1 つ答えさせる(止めるのは続ける)。
			held.shift()?.release();
			await flush();
			expect(maxInFlight, `round ${round}: after an answer`).toBeLessThanOrEqual(1);
		}
		await releaseEverything();
		expect(maxInFlight).toBeLessThanOrEqual(1);
	});
});
