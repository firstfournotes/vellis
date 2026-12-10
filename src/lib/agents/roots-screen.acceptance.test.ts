/**
 * 要件94 段階2b(root ごとの組・契約16)の受け入れテスト — 画面(AC-94-28)の純関数: 行の場所の欄の文字と、`roots` の無いマシンの root の組。
 * docs/requirements/req-94.md「段階2b: root ごとの組(契約16)」の「行の場所の欄(t3)」「一覧の形」。部品の配線は
 * src/components/agents/AgentsWindowView.req94-roots.wiring.test.ts、畳んだ状態の保存は ./collapsed-roots.acceptance.test.ts。
 *
 * 判定するもの:
 * - AC-94-28(場所の欄): `placeTitle(origin)` が今の場所の組の名前(Rust の `PlaceKind::title` と同じ決まり: `Vellis`・`tmux`・`Claude.app` → `Claude app`・
 *   ほかの `.app` はその名前・`Background`・`Other`)を返す。`rowPlaceText(origin)` が `<場所の名前> · <中身>` を返す
 *   (`Vellis · <root の名前> › <タブの題>`・`tmux · coo · ttys003`・`tmux · ttys003`・`iTerm · ttys004`・`Claude app`・`Background`・`Other · ttys008`)。
 *   中身が無い(tty が無いリモートの行など)ときは場所の名前だけ。空の文字列は無いものとみる
 * - Rust の `PlaceKind::title` の決まりが上と同じであること(table.rs の走査。TS と Rust が別々に変わらないように)
 * - AC-94-28(一覧の形): `machineRoots(machine)` が、Rust の JSON の `roots` があればそれをそのまま(順も中身も)返す。
 *   `roots` が無い(古い形・`roots` を持たないフィクスチャ)ときは places の行から root の組を作る: 行の `root.path` ごと(root の無い行は Other)・
 *   名前は path の最後のフォルダ・`display_path` は行の root のもの・待ちの数は ◆ の行・並びは Rust の `group_by_root` と同じ
 *   (待ちのある root が先・名前の順で大文字小文字を区別しない・同じ名前は path の順・Other は最後)・同じ名前の root が 2 つ以上なら
 *   `parent_hint` に display_path の親のフォルダ・組の中の行は places の順のまま
 *
 * ## 公開の形(implementer はこれに合わせる。`./snapshot` から export)
 * - `export function placeTitle(origin: Origin): string`
 * - `export function rowPlaceText(origin: Origin): string`(区切りは ` · `=U+00B7 の前後に空白。Vellis の root と題の間は ` › `)
 * - `export function machineRoots(machine: MachineGroup): RootGroup[]`
 *
 * ## 赤の源
 * `./snapshot` に `placeTitle` / `rowPlaceText` / `machineRoots` が無いので呼び出しで赤。
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - 場所の名前は Rust の行に欄を足さず、TS で origin から作る(`AgentRow` の Rust のリテラルを増やさない・Rust の `PlaceKind::title` と同じ決まりかを
 *   table.rs の走査で固定する)
 * - `roots` の無い MachineGroup は places の行から組を作る(既存の画面のテストの多くが `roots` 無しの MachineGroup で描くため。それらを書き換えずに緑のまま
 *   にする)。行の並べ直し(契約5 の順)は状態の写し方を TS に持たないため行わず、places の順のまま。待ちは記号 ◆(Rust の `display` で rank 0 の 4 つが ◆)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { machineRoots, placeTitle, rowPlaceText, type AgentRow, type MachineGroup, type Origin, type RootGroup, type RowRoot } from './snapshot';

const DOT = '·';

const waitingDisplay = { symbol: '◆', label: 'Needs permission', detail: null };
const idleDisplay = { symbol: '○', label: 'Idle', detail: null };

function row(key: string, root: RowRoot | null, waiting = false, origin: Origin = { place: 'tmux', tty: null }): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: waiting ? { kind: 'needs_permission' } : { kind: 'idle' },
		display: waiting ? waitingDisplay : idleDisplay,
		name: key,
		cwd: root ? root.display_path : null,
		session_id: null,
		pid: null,
		started_at_ms: null,
		changed_at_ms: 0,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root,
	};
}

const root = (path: string, display_path: string): RowRoot => ({ path, display_path });

// ---------------------------------------------------------------------------
// 行の場所の欄(t3)
// ---------------------------------------------------------------------------

describe('AC-94-28: placeTitle is the place group name of the row (the rule of Rust PlaceKind::title)', () => {
	it('Vellis, tmux, Claude app, an app by its own name, Background, Other', () => {
		expect(placeTitle({ place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' })).toBe('Vellis');
		expect(placeTitle({ place: 'tmux', tty: 'ttys003', session: 'coo' })).toBe('tmux');
		expect(placeTitle({ place: 'tmux', tty: null })).toBe('tmux');
		expect(placeTitle({ place: 'app', name: 'Claude', tty: null })).toBe('Claude app');
		expect(placeTitle({ place: 'app', name: 'iTerm', tty: 'ttys004' })).toBe('iTerm');
		expect(placeTitle({ place: 'app', name: 'Terminal', tty: 'ttys005' })).toBe('Terminal');
		expect(placeTitle({ place: 'background', tty: null })).toBe('Background');
		expect(placeTitle({ place: 'other', tty: 'ttys008' })).toBe('Other');
	});

	it('Rust PlaceKind::title has the same rule (table.rs), so the two sides cannot drift apart', () => {
		const here = fileURLToPath(new URL('.', import.meta.url));
		const table = readFileSync(join(here, '../../../src-tauri/src/agents/table.rs'), 'utf8').replace(/\s+/g, '');
		expect(table).toContain('constCLAUDE_APP_NAME:&str="Claude";');
		for (const arm of [
			'PlaceKind::Vellis=>"Vellis".to_string()',
			'PlaceKind::Tmux=>"tmux".to_string()',
			// "Claude app" with the white space taken out
			'PlaceKind::App{name}ifname==CLAUDE_APP_NAME=>"Claudeapp".to_string()',
			'PlaceKind::App{name}=>name.clone()',
			'PlaceKind::Background=>"Background".to_string()',
			'PlaceKind::Other=>"Other".to_string()',
		]) {
			expect(table, `table.rs PlaceKind::title has ${arm}`).toContain(arm);
		}
	});
});

describe('AC-94-28: rowPlaceText puts the place name first in the place column', () => {
	it('Vellis: "Vellis · <root name> › <tab title>"', () => {
		expect(rowPlaceText({ place: 'vellis', session_id: 3, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' })).toBe(
			`Vellis ${DOT} product-vellis › Terminal`
		);
	});

	it('tmux: "tmux · <session> · <tty>"; without a session "tmux · <tty>"; without a tty "tmux · <session>"; with neither "tmux"', () => {
		expect(rowPlaceText({ place: 'tmux', tty: 'ttys003', session: 'coo' })).toBe(`tmux ${DOT} coo ${DOT} ttys003`);
		expect(rowPlaceText({ place: 'tmux', tty: 'ttys003', session: null })).toBe(`tmux ${DOT} ttys003`);
		expect(rowPlaceText({ place: 'tmux', tty: 'ttys003' })).toBe(`tmux ${DOT} ttys003`);
		expect(rowPlaceText({ place: 'tmux', tty: null, session: 'coo' })).toBe(`tmux ${DOT} coo`);
		expect(rowPlaceText({ place: 'tmux', tty: null })).toBe('tmux');
	});

	it('apps: "iTerm · ttys004", "Claude app" (no tty), "Claude app · <tty>" when it has one', () => {
		expect(rowPlaceText({ place: 'app', name: 'iTerm', tty: 'ttys004' })).toBe(`iTerm ${DOT} ttys004`);
		expect(rowPlaceText({ place: 'app', name: 'Claude', tty: null })).toBe('Claude app');
		expect(rowPlaceText({ place: 'app', name: 'Claude', tty: 'ttys009' })).toBe(`Claude app ${DOT} ttys009`);
	});

	it('Background and Other: the name, then the tty when there is one', () => {
		expect(rowPlaceText({ place: 'background', tty: null })).toBe('Background');
		expect(rowPlaceText({ place: 'background', tty: 'ttys010' })).toBe(`Background ${DOT} ttys010`);
		expect(rowPlaceText({ place: 'other', tty: 'ttys008' })).toBe(`Other ${DOT} ttys008`);
		expect(rowPlaceText({ place: 'other', tty: null })).toBe('Other');
	});

	it('an empty tty or session counts as none (no dangling separator)', () => {
		expect(rowPlaceText({ place: 'tmux', tty: '', session: '' })).toBe('tmux');
		expect(rowPlaceText({ place: 'tmux', tty: 'ttys003', session: '' })).toBe(`tmux ${DOT} ttys003`);
		expect(rowPlaceText({ place: 'other', tty: '' })).toBe('Other');
	});
});

// ---------------------------------------------------------------------------
// マシンの root の組(Rust の roots・無ければ places から)
// ---------------------------------------------------------------------------

describe('AC-94-28: machineRoots takes the root groups Rust sent, as they are', () => {
	it('roots present: the same groups in the same order, even when the places would group the rows otherwise', () => {
		const beta = row('b', root('/Users/me/w/beta', '~/w/beta'));
		const alpha = row('a', root('/Users/me/w/alpha', '~/w/alpha'));
		const roots: RootGroup[] = [
			{ path: '/Users/me/w/beta', display_path: '~/w/beta', name: 'beta', parent_hint: null, waiting: 0, rows: [beta] },
			{ path: '/Users/me/w/alpha', display_path: '~/w/alpha', name: 'alpha', parent_hint: null, waiting: 0, rows: [alpha] },
		];
		const machine: MachineGroup = {
			name: 'This Mac',
			places: [{ kind: { kind: 'tmux' }, title: 'tmux', waiting: 0, rows: [alpha, beta] }],
			remote: null,
			roots,
		};
		expect(machineRoots(machine)).toEqual(roots);
		expect(machineRoots(machine).map((g: RootGroup) => g.name)).toEqual(['beta', 'alpha']);
	});
});

describe('AC-94-28: machineRoots builds the root groups from the places when the machine has no roots', () => {
	it('no places, no roots: no groups', () => {
		expect(machineRoots({ name: 'This Mac', places: [] })).toEqual([]);
		expect(machineRoots({ name: 'This Mac', places: [], remote: null })).toEqual([]);
	});

	it('rows without a root are one Other group, rows kept in the places order', () => {
		const a = row('a', null);
		const b = row('b', null, true);
		const c = row('c', null);
		const groups = machineRoots({
			name: 'This Mac',
			places: [
				{ kind: { kind: 'vellis' }, title: 'Vellis', waiting: 1, rows: [b] },
				{ kind: { kind: 'tmux' }, title: 'tmux', waiting: 0, rows: [a, c] },
			],
		});
		expect(groups).toHaveLength(1);
		expect(groups[0]).toEqual({ path: null, display_path: null, name: 'Other', parent_hint: null, waiting: 1, rows: [b, a, c] });
	});

	it('groups by root path across places: waiting roots first, then by name ignoring case, Other last; a shared name gets the parent folder', () => {
		const vellisMain = root('/Users/me/w/vellis', '~/w/vellis');
		const vellisOld = root('/Users/me/old/vellis', '~/old/vellis');
		const notes = root('/Users/me/Notes', '~/Notes');
		const alpha = root('/Users/me/w/alpha', '~/w/alpha');
		const r1 = row('r1', vellisOld);
		const r2 = row('r2', notes);
		const r3 = row('r3', null);
		const r4 = row('r4', vellisMain, true);
		const r5 = row('r5', alpha);
		const r6 = row('r6', vellisMain);
		const groups = machineRoots({
			name: 'This Mac',
			places: [
				{ kind: { kind: 'vellis' }, title: 'Vellis', waiting: 1, rows: [r4, r1] },
				{ kind: { kind: 'tmux' }, title: 'tmux', waiting: 0, rows: [r2, r3, r6] },
				{ kind: { kind: 'app', name: 'iTerm' }, title: 'iTerm', waiting: 0, rows: [r5] },
			],
			remote: null,
		});
		expect(groups.map((g: RootGroup) => g.name)).toEqual(['vellis', 'alpha', 'Notes', 'vellis', 'Other']);
		expect(groups[0]).toEqual({ path: '/Users/me/w/vellis', display_path: '~/w/vellis', name: 'vellis', parent_hint: '~/w', waiting: 1, rows: [r4, r6] });
		expect(groups[1]).toEqual({ path: '/Users/me/w/alpha', display_path: '~/w/alpha', name: 'alpha', parent_hint: null, waiting: 0, rows: [r5] });
		expect(groups[2]).toEqual({ path: '/Users/me/Notes', display_path: '~/Notes', name: 'Notes', parent_hint: null, waiting: 0, rows: [r2] });
		expect(groups[3]).toEqual({ path: '/Users/me/old/vellis', display_path: '~/old/vellis', name: 'vellis', parent_hint: '~/old', waiting: 0, rows: [r1] });
		expect(groups[4]).toEqual({ path: null, display_path: null, name: 'Other', parent_hint: null, waiting: 0, rows: [r3] });
	});

	it('the same name without waiting: by path; a trailing slash does not change the name', () => {
		const b = row('b', root('/srv/b/app/', '/srv/b/app/'));
		const a = row('a', root('/srv/a/app', '/srv/a/app'));
		const groups = machineRoots({ name: 'mac-mini', places: [{ kind: { kind: 'tmux' }, title: 'tmux', waiting: 0, rows: [b, a] }] });
		expect(groups.map((g: RootGroup) => [g.name, g.path, g.parent_hint])).toEqual([
			['app', '/srv/a/app', '/srv/a'],
			['app', '/srv/b/app/', '/srv/b'],
		]);
	});
});

// ---------------------------------------------------------------------------
// 配線の走査(部品とページ)
// ---------------------------------------------------------------------------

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

describe('AC-94-28: the view draws roots with the shared rules, and the page hands it the window storage', () => {
	const here = fileURLToPath(new URL('.', import.meta.url));
	const code = (rel: string) => stripComments(readFileSync(join(here, rel), 'utf8'));

	it('AgentsWindowView.svelte uses machineRoots, rootHeading, rowPlaceText and the collapsed-roots functions; it no longer draws place headings', () => {
		const view = code('../../components/agents/AgentsWindowView.svelte');
		for (const fn of ['machineRoots', 'rootHeading', 'rowPlaceText', 'loadCollapsedRoots', 'saveCollapsedRoots', 'toggleRootCollapsed']) {
			expect(view, `the view uses ${fn} (one place for the rule)`).toContain(fn);
		}
		for (const testid of ['agents-root', 'agents-root-heading', 'agents-root-title', 'agents-root-hint']) {
			expect(view, `data-testid="${testid}"`).toContain(`data-testid="${testid}"`);
		}
		expect(view).toContain('aria-expanded');
		expect(view, 'the place groups are gone from the screen (契約16)').not.toContain('agents-place-heading');
		expect(view).not.toContain('placeHeading(');
	});

	it('routes/agents/+page.svelte passes a storage to AgentsWindowView (so the folded roots survive a restart)', () => {
		const page = code('../../routes/agents/+page.svelte');
		const tag = page.match(/<AgentsWindowView\b[\s\S]*?\/>/)?.[0] ?? '';
		expect(tag, 'the page renders AgentsWindowView').not.toBe('');
		expect(tag, 'the page passes storage').toMatch(/(?:\bstorage=\{[^}]+\}|\{storage\})/);
		expect(tag).not.toMatch(/\bstorage=\{\s*(?:null|undefined)\s*\}/);
	});
});
