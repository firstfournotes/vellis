/**
 * 要件94 段階1(Agents の窓)の受け入れテスト — 窓の型と整形(`snapshot.ts`)と、文書の窓側の配線のソース走査(unit プロジェクト)。
 * docs/requirements/req-94.md 契約3・5・7・8・9・10・12。公開の形は docs/requirements/req-94-interfaces.md §4.2〜§4.4・§5。
 *
 * 判定するもの:
 * - AC-94-7: 文書の窓は `agents_show_terminal` を聞いてそのタブを表にする(+page.svelte)。表のタブを `agents_terminal_shown` で知らせる(契約5)
 * - AC-94-3a / AC-94-3: TerminalView が xterm.js に 7501 の受け口を付け(`terminal_spawn` より前)、記録の変化を `agents_report_records` で知らせ、
 *   シェルの終了で `onProcessExit` を当てる
 * - AC-94-8 / AC-94-9: 使用量の整形(%・リセットまで・Estimated $)・つなぎ方の例(settings.json は読まない)
 *   → 要件104 で改めた(2026-12-10 由谷承認 2・区分=仕様の変更に合わせる): 中継の案内は帯から一覧の下に移り、文言が
 *   `Per-session cost and context need the status line relay.`(USAGE_NOT_CONNECTED_MESSAGE)と `Connect…`(CONNECT_USAGE_LABEL)になった
 *   (要件104 契約4 の 2)。Rust の同じ名前の定数と一字一句同じことの検査・例とコピーの中身・settings.json を読まないことの検査は変えていない。
 *   AC-94-2 の command の集合に `agents_open_usage`・`usage_limits` を足した(承認 3。Rust の AGENTS_WINDOW_COMMANDS と同じ)
 * - AC-94-10: 待ちの数の文言(0 は出さない)・子の部品 `components/agents/WaitingCount.svelte` の配線(`status-waiting` → `agents_show_window`)と
 *   StatusBar がそれを描くこと(StatusBar.svelte 自身には `<button` を置かない=要件92 追補a 契約5 の既存テストと両立)
 * - AC-94-2: Agents の窓で描かれるもの(`routes/agents/` と、そこから import される部品の木)が呼ぶ command は許された 4 つ + `get_theme` だけ
 *   (文書の窓の StatusBar で描かれる `WaitingCount.svelte` は対象外=`agents_show_window` を呼ぶのは文書の窓)
 * - AC-94-12: TS / Svelte 側の禁じる文字列(`.claude`・OAuth・API・ネットワーク・localStorage)・`{@html}` を使わない・文言は英語
 * - AC-94-14(2026-12-06): 組の見出しの文字 `placeHeading`(`tmux (8 · 1 waiting)` / `tmux (8)`)・`THIS_MAC` が Rust と同じ綴り・`allRows` が machines → places → rows を平らに。
 *   TS / Svelte 側に `In Vellis` / `Outside Vellis` / `in_vellis` が無い(走査)
 * - AC-94-15(2026-12-06): 部品は `components/agents/AgentsWindowView.svelte`。改める前の部品の名前は `src/`・`src-tauri/src/` のどこにも残らない(走査)
 *
 * ## 赤の源
 * `./snapshot` に `THIS_MAC` / `placeHeading` / `allRows` が無いので import で赤。走査の対象 `components/agents/AgentsWindowView.svelte` も無い(今は改める前の名前)。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	AGENTS_SHOW_TERMINAL_EVENT,
	AGENTS_SNAPSHOT_EVENT,
	AGENTS_WINDOW_STATE_EVENT,
	CONNECT_USAGE_LABEL,
	NO_SESSIONS_MESSAGE,
	THIS_MAC,
	USAGE_NOT_CONNECTED_MESSAGE,
	USAGE_RELAY_EXAMPLE,
	allRows,
	estimatedCostTotal,
	formatAge,
	formatEstimatedCost,
	formatPercent,
	formatResetIn,
	lastUpdatedLabel,
	placeHeading,
	waitingLabel,
	type AgentRow,
	type AgentsSnapshot,
	type PlaceGroup,
	type UsageState,
} from './snapshot';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const here = fileURLToPath(new URL('.', import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), 'utf8');
const readOrEmpty = (rel: string) => {
	try {
		return read(rel);
	} catch {
		return '';
	}
};

/** `//` の行コメント(URL の `://` は残す)・ブロックコメント・HTML のコメントを剥がす。 */
function stripComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.split('\n')
		.map((line) => {
			const i = line.indexOf('//');
			if (i < 0) return line;
			if (i > 0 && line[i - 1] === ':') return line;
			return line.slice(0, i);
		})
		.join('\n');
}

const code = (rel: string) => stripComments(read(rel));
const flat = (s: string) => s.replace(/\s+/g, '');

/** 本要件で足した TS / Svelte(テストとフィクスチャを除く)。 */
function agentsSources(): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	const walk = (dir: string, prefix: string) => {
		let entries: string[];
		try {
			entries = readdirSync(dir).sort();
		} catch {
			return;
		}
		for (const name of entries) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) {
				if (name !== '__fixtures__') walk(path, `${prefix}${name}/`);
			} else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$/.test(name)) {
				out.push([`${prefix}${name}`, stripComments(readFileSync(path, 'utf8'))]);
			}
		}
	};
	walk(here, 'src/lib/agents/');
	walk(join(here, '../../routes/agents'), 'src/routes/agents/');
	walk(join(here, '../../components/agents'), 'src/components/agents/');
	return out;
}

const isCjk = (s: string) => /[぀-ヿ㐀-䶿一-鿿＀-￯]/.test(s);

function usage(by: Record<string, number>, connected = true): UsageState {
	return {
		connected,
		five_hour: null,
		seven_day: null,
		by_session: Object.fromEntries(
			Object.entries(by).map(([k, cost]) => [k, { model: null, context_used_percentage: null, cost_usd: cost, received_at_ms: 0 }])
		),
	};
}

function row(sessionId: string | null, status: AgentRow['status'] = { kind: 'idle' }): AgentRow {
	return {
		key: `k-${sessionId}`,
		kind: 'claude',
		origin: { place: 'tmux', tty: null },
		status,
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'x',
		cwd: null,
		session_id: sessionId,
		pid: null,
		started_at_ms: null,
		changed_at_ms: 0,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
	};
}

// ---------------------------------------------------------------------------
// 型と定数(Rust と同じ綴り)
// ---------------------------------------------------------------------------

describe('AC-94-7 / AC-94-10: event names and messages match the Rust side letter for letter', () => {
	it('the three events', () => {
		expect(AGENTS_SNAPSHOT_EVENT).toBe('agents_snapshot');
		expect(AGENTS_SHOW_TERMINAL_EVENT).toBe('agents_show_terminal');
		expect(AGENTS_WINDOW_STATE_EVENT).toBe('agents_window_state');
		const rust = code('../../../src-tauri/src/agents/mod.rs');
		expect(rust).toContain(`pub const AGENTS_SNAPSHOT_EVENT: &str = "${AGENTS_SNAPSHOT_EVENT}"`);
		expect(rust).toContain(`pub const AGENTS_SHOW_TERMINAL_EVENT: &str = "${AGENTS_SHOW_TERMINAL_EVENT}"`);
		expect(rust).toContain(`pub const AGENTS_WINDOW_STATE_EVENT: &str = "${AGENTS_WINDOW_STATE_EVENT}"`);
		expect(rust).toContain(`pub const NO_SESSIONS_MESSAGE: &str = "${NO_SESSIONS_MESSAGE}"`);
		expect(rust).toContain(`pub const USAGE_NOT_CONNECTED_MESSAGE: &str = "${USAGE_NOT_CONNECTED_MESSAGE}"`);
		expect(rust).toContain(`pub const CONNECT_USAGE_LABEL: &str = "${CONNECT_USAGE_LABEL}"`);
		const table = code('../../../src-tauri/src/agents/table.rs');
		expect(table).toContain(`pub const THIS_MAC: &str = "${THIS_MAC}"`);
	});

	it('the English messages', () => {
		expect(NO_SESSIONS_MESSAGE).toBe('No Claude Code sessions are running.');
		// 要件104 で改めた(2026-12-10 由谷承認 2): 案内は一覧の下の小さい 1 行と Connect…(要件104 契約4 の 2)
		expect(USAGE_NOT_CONNECTED_MESSAGE).toBe('Per-session cost and context need the status line relay.');
		expect(CONNECT_USAGE_LABEL).toBe('Connect…');
		expect(THIS_MAC).toBe('This Mac');
	});
});

// ---------------------------------------------------------------------------
// AC-94-14 — 組の見出しと平らな行(契約5・2026-12-06)
// ---------------------------------------------------------------------------

describe('AC-94-14: placeHeading and allRows', () => {
	const group = (title: string, rows: AgentRow[], waiting: number, kind: PlaceGroup['kind'] = { kind: 'tmux' }): PlaceGroup => ({ kind, title, waiting, rows });

	it('placeHeading: "<title> (<count>)" and, when someone waits, "<title> (<count> · <waiting> waiting)"', () => {
		const eight = Array.from({ length: 8 }, (_, i) => row(`s${i}`));
		expect(placeHeading(group('tmux', eight, 1))).toBe('tmux (8 · 1 waiting)');
		expect(placeHeading(group('tmux', eight, 0))).toBe('tmux (8)');
		expect(placeHeading(group('tmux', eight, 3))).toBe('tmux (8 · 3 waiting)');
		expect(placeHeading(group('Vellis', [row('a')], 1, { kind: 'vellis' }))).toBe('Vellis (1 · 1 waiting)');
		expect(placeHeading(group('Claude app', [row(null)], 0, { kind: 'app', name: 'Claude' }))).toBe('Claude app (1)');
		expect(placeHeading(group('Background', [row(null), row('b')], 0, { kind: 'background' }))).toBe('Background (2)');
		// the count is the rows, not a number carried separately (one source of truth)
		expect(placeHeading(group('Other', [], 0, { kind: 'other' }))).toBe('Other (0)');
	});

	it('allRows flattens machines → places → rows in order; estimatedCostTotal sums over every group', () => {
		const snapshot: AgentsSnapshot = {
			machines: [
				{
					name: THIS_MAC,
					places: [
						group('Vellis', [row('a'), row('c')], 0, { kind: 'vellis' }),
						group('tmux', [row('b')], 0),
						group('Background', [row(null)], 0, { kind: 'background' }),
					],
				},
			],
			waiting_count: 0,
			usage: usage({ a: 0.0421, b: 1.0, gone: 5 }),
			failure: null,
			stale: false,
			updated_at_ms: null,
			generated_at_ms: 0,
		};
		expect(allRows(snapshot).map((r) => r.session_id)).toEqual(['a', 'c', 'b', null]);
		expect(estimatedCostTotal(snapshot.usage, allRows(snapshot))).toBeCloseTo(1.0421, 6);
		expect(allRows({ ...snapshot, machines: [{ name: THIS_MAC, places: [] }] })).toEqual([]);
		expect(allRows({ ...snapshot, machines: [] })).toEqual([]);
	});

	it('no In Vellis / Outside Vellis left in the agents sources (TS / Svelte, outside comments)', () => {
		const sources = agentsSources();
		expect(sources.length).toBeGreaterThanOrEqual(4);
		for (const [rel, src] of sources) {
			for (const needle of ['In Vellis', 'Outside Vellis', 'in_vellis', "'outside'", "'in_vellis'"]) {
				expect(src, `${rel} must not contain ${JSON.stringify(needle)} (契約5 2026-12-06: the groups are machine → place)`).not.toContain(needle);
			}
		}
	});
});

// ---------------------------------------------------------------------------
// AC-94-15 — 部品の名前(2026-12-06)
// ---------------------------------------------------------------------------

/** `dir` 以下の .ts / .svelte / .rs(テストを含む・node_modules と target を除く)。 */
function walkSources(dir: string, prefix: string, out: Array<[string, string]>) {
	let entries: string[];
	try {
		entries = readdirSync(dir).sort();
	} catch {
		return;
	}
	for (const name of entries) {
		if (name === 'node_modules' || name === 'target' || name.startsWith('.')) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) walkSources(path, `${prefix}${name}/`, out);
		else if (/\.(ts|svelte|rs)$/.test(name)) out.push([`${prefix}${name}`, readFileSync(path, 'utf8')]);
	}
}

describe('AC-94-15: the window\'s component is AgentsWindowView.svelte and the old name is gone', () => {
	// The old name is spelled in two halves so this file does not match itself.
	const oldName = 'Agents' + 'Panel';

	it('components/agents/AgentsWindowView.svelte exists and routes/agents/+page.svelte renders it', () => {
		const view = readOrEmpty('../../components/agents/AgentsWindowView.svelte');
		expect(view.length, 'src/components/agents/AgentsWindowView.svelte must exist').toBeGreaterThan(0);
		expect(view).toContain('data-testid="agents-window-view"');
		const page = code('../../routes/agents/+page.svelte');
		expect(page).toMatch(/import\s+AgentsWindowView\s+from\s+'\.\.\/\.\.\/components\/agents\/AgentsWindowView\.svelte'/);
		expect(page).toMatch(/<AgentsWindowView\b/);
	});

	it(`"${'Agents' + 'Panel'}" appears nowhere under src/ or src-tauri/src/ (code, comments and tests alike)`, () => {
		const out: Array<[string, string]> = [];
		walkSources(join(here, '../..'), 'src/', out);
		walkSources(join(here, '../../../src-tauri/src'), 'src-tauri/src/', out);
		expect(out.length).toBeGreaterThan(50);
		const offenders = out.filter(([, src]) => src.includes(oldName)).map(([rel]) => rel);
		expect(offenders, `the old component name must not survive the rename (AC-94-15): ${offenders.join(', ')}`).toEqual([]);
		expect(out.some(([rel]) => rel === 'src/components/agents/AgentsWindowView.svelte')).toBe(true);
		expect(out.some(([rel]) => rel === 'src/components/agents/AgentsWindowView.req94.wiring.test.ts'), 'the wiring test moved with the component').toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-94-10 — 待ちの数
// ---------------------------------------------------------------------------

describe('AC-94-10: waitingLabel', () => {
	it('0 shows nothing; otherwise "N waiting"', () => {
		expect(waitingLabel(0)).toBeNull();
		expect(waitingLabel(1)).toBe('1 waiting');
		expect(waitingLabel(12)).toBe('12 waiting');
		expect(waitingLabel(-1)).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-94-8 / AC-94-9 — 使用量の整形
// ---------------------------------------------------------------------------

describe('AC-94-8: formatting of the usage band', () => {
	it('formatPercent: "—" when unknown, rounded, clamped to 0–100', () => {
		expect(formatPercent(null)).toBe('—');
		expect(formatPercent(undefined)).toBe('—');
		expect(formatPercent(37.4)).toBe('37%');
		expect(formatPercent(37.5)).toBe('38%');
		expect(formatPercent(0)).toBe('0%');
		expect(formatPercent(100)).toBe('100%');
		expect(formatPercent(150)).toBe('100%');
		expect(formatPercent(-3)).toBe('0%');
		expect(formatPercent(Number.NaN)).toBe('—');
	});

	it('formatResetIn: hours and minutes until resets_at (Unix seconds)', () => {
		const now = 1_796_328_000_000;
		expect(formatResetIn(now / 1000 + 2 * 3600 + 5 * 60, now)).toBe('resets in 2 h 5 min');
		expect(formatResetIn(now / 1000 + 12 * 60, now)).toBe('resets in 12 min');
		expect(formatResetIn(now / 1000 + 3 * 3600, now)).toBe('resets in 3 h');
		expect(formatResetIn(now / 1000 - 10, now)).toBe('resets now');
		expect(formatResetIn(null, now)).toBe('—');
		expect(formatResetIn(undefined, now)).toBe('—');
	});

	it('formatEstimatedCost: always says Estimated, two decimals', () => {
		expect(formatEstimatedCost(null)).toBe('—');
		expect(formatEstimatedCost(undefined)).toBe('—');
		expect(formatEstimatedCost(0.0421)).toBe('Estimated $0.04');
		expect(formatEstimatedCost(1.234)).toBe('Estimated $1.23');
		expect(formatEstimatedCost(0)).toBe('Estimated $0.00');
		expect(formatEstimatedCost(12)).toBe('Estimated $12.00');
	});

	it('estimatedCostTotal: only the sessions in the list', () => {
		const u = usage({ a: 0.0421, b: 1.0, gone: 5 });
		expect(estimatedCostTotal(u, [row('a'), row('b'), row(null)])).toBeCloseTo(1.0421, 6);
		expect(estimatedCostTotal(u, [row('b')])).toBeCloseTo(1.0, 6);
		expect(estimatedCostTotal(u, [row('nobody'), row(null)])).toBeNull();
		expect(estimatedCostTotal(u, [])).toBeNull();
		expect(estimatedCostTotal(usage({}, false), [row('a')])).toBeNull();
	});

	it('formatAge / lastUpdatedLabel', () => {
		const now = 1_000_000_000;
		expect(formatAge(now - 12_000, now)).toBe('12 s');
		expect(formatAge(now - 3 * 60_000, now)).toBe('3 min');
		expect(formatAge(now - 2 * 3_600_000, now)).toBe('2 h');
		expect(formatAge(now - 26 * 3_600_000, now)).toBe('1 d');
		expect(formatAge(now + 5_000, now)).toBe('0 s');
		expect(lastUpdatedLabel(now - 12_000, now)).toBe('Last updated 12 s ago');
		expect(lastUpdatedLabel(null, now)).toBeNull();
	});
});

describe('AC-94-9: how to connect usage', () => {
	it('the example wraps the user\'s current command; settings.json is never read', () => {
		expect(USAGE_RELAY_EXAMPLE).toBe('vellis --statusline-relay -- <your current command>');
		for (const [rel, src] of agentsSources()) {
			expect(src, `${rel} must not read Claude Code's settings`).not.toMatch(/settings\.json/);
		}
	});
});

// ---------------------------------------------------------------------------
// 配線(ソース走査)
// ---------------------------------------------------------------------------

describe('AC-94-3a / AC-94-3: TerminalView attaches the OSC 7501 handler and reports the records', () => {
	const tv = () => code('../../components/TerminalView.svelte');

	it('imports attachProgramStatus / ProgramStatusRecords from $lib/agents/program-status', () => {
		const src = tv();
		expect(src).toMatch(/import\s*\{[^}]*attachProgramStatus[^}]*\}\s*from\s*'\$lib\/agents\/program-status'/);
		expect(src).toMatch(/import\s*\{[^}]*ProgramStatusRecords[^}]*\}\s*from\s*'\$lib\/agents\/program-status'/);
	});

	it('attaches after open() and before terminal_spawn, with the PTY writer as the sink', () => {
		const src = tv();
		const open = src.indexOf('.open(container)');
		const attach = src.indexOf('attachProgramStatus(');
		// main の取り込み(2026-12-07・由谷承認): 要件95 で `invoke<{ id: number; notice: string | null }>('terminal_spawn', {` と型の引数つきになったので、型の引数があってもなくても見つかる探し方にした(順の判定は同じ)。
		const spawn = src.search(/invoke(<[^>]*>)?\('terminal_spawn'/);
		expect(open).toBeGreaterThan(-1);
		expect(attach).toBeGreaterThan(open);
		expect(spawn).toBeGreaterThan(attach);
		const call = src.slice(attach, attach + 400);
		expect(flat(call)).toMatch(/send[,:}]/);
		expect(call).toContain('onReport');
	});

	it('reports the table to Rust (agents_report_records with sessionId / records / tabTitle / rootName) and prunes on exit', () => {
		const src = tv();
		expect(src).toContain("invoke('agents_report_records'");
		const at = src.indexOf("invoke('agents_report_records'");
		const call = flat(src.slice(at, at + 300));
		for (const key of ['sessionId', 'records', 'tabTitle', 'rootName']) expect(call).toContain(key);
		expect(src).toContain('.apply(');
		expect(src).toContain('.onProcessExit()');
		const exitAt = src.indexOf('onExit.onmessage');
		expect(exitAt).toBeGreaterThan(-1);
		expect(src.slice(exitAt, exitAt + 700)).toContain('.onProcessExit()');
		expect(src).toMatch(/tabTitle\??:\s*string/);
		expect(src).toMatch(/rootName\??:\s*string/);
	});
});

describe('AC-94-7 / AC-94-5: the document window brings the terminal tab to the front and tells which tab is shown', () => {
	const page = () => code('../../routes/+page.svelte');

	it('listens to agents_show_terminal and activates the tab of that session', () => {
		const src = page();
		expect(src).toMatch(/import\s*\{[^}]*AGENTS_SHOW_TERMINAL_EVENT[^}]*\}\s*from\s*'\$lib\/agents\/snapshot'/);
		const at = src.indexOf('listen(AGENTS_SHOW_TERMINAL_EVENT');
		expect(at).toBeGreaterThan(-1);
		const handler = src.slice(at, at + 700);
		expect(handler).toContain('session_id');
		expect(handler).toContain('terminalSessions');
		expect(handler).toMatch(/workspace\.activate\(|activateTab\(/);
	});

	it('passes tabTitle and rootName to TerminalView and reports the shown terminal with agents_terminal_shown', () => {
		const src = page();
		const tv = src.indexOf('<TerminalView');
		expect(tv).toBeGreaterThan(-1);
		const tag = src.slice(tv, src.indexOf('/>', tv));
		expect(tag).toMatch(/tabTitle=/);
		expect(tag).toMatch(/rootName=/);
		const shown = src.indexOf("invoke('agents_terminal_shown'");
		expect(shown).toBeGreaterThan(-1);
		expect(flat(src.slice(shown, shown + 120))).toContain('sessionId');
		const before = src.slice(Math.max(0, shown - 900), shown);
		expect(before).toMatch(/\$effect\(|onFocusChanged/);
		expect(before + src.slice(shown, shown + 200)).toContain('activeTabId');
	});
});

describe('AC-94-10: the StatusBar shows the waiting count (in its own part) and opens the Agents window', () => {
	// 判断の記録(2026-12-04・実装役の報告から): 要件92 追補a 契約5 の既存テスト(title-bar.page-wiring.acceptance.test.ts)が
	// StatusBar.svelte のソースに `<button` があること自体を禁じる。承認を増やさず両立させるため、待ちの数のボタンは子の部品
	// `components/agents/WaitingCount.svelte` に置き、StatusBar.svelte はそれを描くだけにする(DOM の判定は StatusBar.req94-waiting.wiring.test.ts)。
	it('WaitingCount.svelte subscribes to the snapshot, renders status-waiting as a button, invokes agents_show_window', () => {
		const src = code('../../components/agents/WaitingCount.svelte');
		expect(src).toMatch(/import\s*\{[^}]*subscribeAgentsSnapshot[^}]*\}\s*from\s*'\$lib\/agents\/snapshot'/);
		expect(src).toMatch(/import\s*\{[^}]*waitingLabel[^}]*\}\s*from\s*'\$lib\/agents\/snapshot'/);
		expect(src).toContain('subscribeAgentsSnapshot(');
		expect(src).toContain('waiting_count');
		expect(src).toContain('data-testid="status-waiting"');
		const at = src.indexOf('data-testid="status-waiting"');
		const tagStart = src.lastIndexOf('<button', at);
		expect(tagStart).toBeGreaterThan(-1);
		expect(src.slice(tagStart, at)).not.toContain('>');
		expect(src).toContain("invoke('agents_show_window')");
	});

	it('StatusBar.svelte renders <WaitingCount /> and still holds no <button> of its own (要件92 追補a 契約5)', () => {
		const src = code('../../components/StatusBar.svelte');
		expect(src).toMatch(/import\s+WaitingCount\s+from\s+'\.\/agents\/WaitingCount\.svelte'/);
		expect(src.match(/<WaitingCount\b/g) ?? []).toHaveLength(1);
		expect(src).not.toMatch(/<button\b/);
		expect(src).not.toContain('status-waiting');
		expect(src).not.toContain('subscribeAgentsSnapshot');
		const waiting = src.indexOf('<WaitingCount');
		const file = src.indexOf('class="status-file"');
		expect(file).toBeGreaterThan(-1);
		expect(waiting).toBeLessThan(file);
	});
});

/**
 * Agents の窓で描かれるもの = `src/routes/agents/` の下の .svelte / .ts と、そこから(推移的に)import される `.svelte` / `$lib` の .ts。
 * 判断の記録(2026-12-04・実装役の報告から): `src/components/agents/*` 全部を対象にすると、文書の窓の StatusBar で描かれる
 * `WaitingCount.svelte`(`invoke('agents_show_window')` を呼ぶ・Agents の窓では描かれない)まで禁じてしまう。契約1 の権限は「Agents の窓から
 * 呼べる command」の話なので、対象を窓の import の木に絞る(名指しで外すより、後から部品が増えても判定が追う)。
 */
function agentsWindowSources(): Array<[string, string]> {
	const srcRoot = join(here, '../..');
	const seen = new Map<string, string>();
	const queue: string[] = [];
	const enqueue = (abs: string) => {
		if (seen.has(abs)) return;
		let text: string;
		try {
			text = readFileSync(abs, 'utf8');
		} catch {
			return;
		}
		seen.set(abs, stripComments(text));
		queue.push(abs);
	};
	for (const name of (() => {
		try {
			return readdirSync(join(srcRoot, 'routes/agents')).sort();
		} catch {
			return [] as string[];
		}
	})()) {
		if (/\.(svelte|ts)$/.test(name) && !/\.test\.ts$/.test(name)) enqueue(join(srcRoot, 'routes/agents', name));
	}
	while (queue.length) {
		const abs = queue.shift()!;
		const text = seen.get(abs)!;
		for (const m of text.matchAll(/from\s+'([^']+)'/g)) {
			const spec = m[1];
			let target: string | null = null;
			if (spec.startsWith('$lib/')) target = join(srcRoot, 'lib', spec.slice('$lib/'.length));
			else if (spec.startsWith('.')) target = join(abs, '..', spec);
			if (!target) continue;
			if (target.endsWith('.svelte') || target.endsWith('.ts')) enqueue(target);
			else {
				enqueue(`${target}.ts`);
				enqueue(`${target}.svelte.ts`);
			}
		}
	}
	return Array.from(seen.entries()).map(([abs, text]) => [abs.slice(srcRoot.length - 'src'.length), text]);
}

describe('AC-94-2: the Agents window page calls only the commands allowed for its label', () => {
	it('routes/agents/* and every component it imports invoke nothing outside the allowed set', () => {
		const sources = agentsWindowSources();
		expect(sources.map(([rel]) => rel).some((rel) => rel.endsWith('routes/agents/+page.svelte')), 'src/routes/agents/+page.svelte must exist').toBe(true);
		expect(sources.map(([rel]) => rel).some((rel) => rel.endsWith('components/agents/AgentsWindowView.svelte')), 'the page must render AgentsWindowView.svelte').toBe(true);
		expect(sources.map(([rel]) => rel).some((rel) => rel.endsWith('WaitingCount.svelte')), 'WaitingCount belongs to the document window (StatusBar), not to the Agents window').toBe(false);
		// 要件94 段階2 で更新(2026-12-07 由谷承認): リモートのマシンの command 2 つ(agents_ssh_hosts / agents_set_remote_hosts)を許可の集合に足す(契約15 (s1))。
		// 要件103 で改めた(2026-12-10 由谷承認 3): 行から root の窓を開く command 2 つ(agents_open_root / agents_root_windows)を許可の集合に足す(要件103 契約4 の 3。Rust の一覧= src-tauri/src/commands/gate.rs の AGENTS_WINDOW_COMMANDS と同じ)。
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3): Agents の窓の右クリックの End Session… が呼ぶ
		// `agents_end_session` を許可の集合に足す(Rust の AGENTS_WINDOW_COMMANDS には周回1 で足してある)。
		// 要件104 で改めた(2026-12-10 由谷承認 3): 帯の棒の command 2 つ(agents_open_usage / usage_limits)を許可の集合に足す(Rust の AGENTS_WINDOW_COMMANDS と同じ)。
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 契約1・2): Agents の窓の Rename Session… が呼ぶ `tmux_rename_session` を
		// 許可の集合に足す(Rust の AGENTS_WINDOW_COMMANDS の末尾と同じ。ほかの tmux の command は足さない)。
		// 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Agents の窓の Show Window が呼ぶ
		// `agents_show_root_window` を許可の集合に足す(Rust の AGENTS_WINDOW_COMMANDS の agents_root_windows の直後と同じ)。
		// 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓のマシンの見出しの New Window が呼ぶ
		// `agents_new_window` を許可の集合に足す(Rust の AGENTS_WINDOW_COMMANDS の agents_show_root_window の直後と同じ)。
		const allowed = new Set(['agents_snapshot', 'agents_focus_session', 'agents_set_always_on_top', 'agents_mark_read', 'get_theme', 'agents_ssh_hosts', 'agents_set_remote_hosts', 'agents_end_session', 'agents_open_root', 'agents_root_windows', 'agents_show_root_window', 'agents_new_window', 'agents_open_usage', 'usage_limits', 'tmux_rename_session']);
		const seen = new Set<string>();
		for (const [rel, src] of sources) {
			for (const m of src.matchAll(/invoke(?:<[^>]*>)?\(\s*'([a-z_]+)'/g)) {
				expect(allowed.has(m[1]), `${rel}: invoke('${m[1]}') is not available in the agents window`).toBe(true);
				seen.add(m[1]);
			}
		}
		for (const cmd of ['agents_snapshot', 'agents_focus_session', 'agents_set_always_on_top', 'agents_mark_read']) {
			expect(seen.has(cmd), `the agents window must use ${cmd}`).toBe(true);
		}
		const page = readOrEmpty('../../routes/agents/+page.svelte');
		expect(page).toContain('AgentsWindowView');
		expect(page).toContain('subscribeAgentsSnapshot(');
		expect(page).toContain('AGENTS_WINDOW_STATE_EVENT');
	});
});

// ---------------------------------------------------------------------------
// AC-94-12 — 触らないもの(TS / Svelte)
// ---------------------------------------------------------------------------

describe('AC-94-12: the front-end agents code touches nothing of Claude Code and renders text as text', () => {
	it('no forbidden strings, no network, no storage', () => {
		const sources = agentsSources();
		expect(sources.length).toBeGreaterThanOrEqual(4);
		const forbidden = ['.claude', '.codex', '.credentials', 'oauth', 'api.anthropic.com', 'keychain', 'Keychain', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'indexedDB'];
		// 要件94 段階2b・由谷 2026-12-09 承認(案B): src/routes/agents/+page.svelte だけは localStorage を許す
		// (畳んだ root の記録を部品に渡すため)。除くのはそのファイルの 'localStorage' の needle だけで、
		// ほかの語(sessionStorage・indexedDB・ネットワークなど)とほかのファイルの localStorage は今までどおり禁じる。
		// そのページでも、localStorage が出てよいのは `typeof localStorage === 'undefined' ? null : localStorage` の形の 1 行だけ。
		const STORAGE_PAGE = 'src/routes/agents/+page.svelte';
		for (const [rel, src] of sources) {
			for (const needle of forbidden) {
				if (rel === STORAGE_PAGE && needle === 'localStorage') continue;
				expect(src, `${rel} must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
			}
		}
		const page = sources.find(([rel]) => rel === STORAGE_PAGE)?.[1] ?? '';
		expect(page.length, `${STORAGE_PAGE} exists`).toBeGreaterThan(0);
		const storageLines = page.split('\n').filter((line) => line.includes('localStorage'));
		expect(storageLines.length, `${STORAGE_PAGE}: localStorage appears on one line only`).toBeLessThanOrEqual(1);
		for (const line of storageLines) {
			expect(line, `${STORAGE_PAGE}: the only localStorage use is the guarded read of the object`).toMatch(
				/^\s*(?:const|let)\s+\w+\s*=\s*typeof localStorage === 'undefined' \? null : localStorage;?\s*$/
			);
		}
	});

	it('msg / title / name are rendered as text: no {@html} in the agents components; no hard-coded colors', () => {
		for (const [rel, src] of agentsSources().filter(([r]) => r.endsWith('.svelte'))) {
			expect(src, `${rel}: {@html} would render untrusted text as markup`).not.toContain('{@html');
			const style = src.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? '';
			expect(style, `${rel}: colors come from tokens (var(--…)), not literals`).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
		}
	});

	it('UI text is English (no CJK in agents sources)', () => {
		for (const [rel, src] of agentsSources()) {
			expect(isCjk(src), `${rel} contains CJK text`).toBe(false);
		}
		const view = readOrEmpty('../../components/agents/AgentsWindowView.svelte');
		expect(view).toContain('Always on Top');
		for (const text of ['In Vellis', 'Outside Vellis']) expect(view, `the 2026-12-06 definition has no "${text}" heading`).not.toContain(text);
	});
});
