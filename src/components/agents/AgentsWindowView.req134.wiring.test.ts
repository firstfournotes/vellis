/**
 * 要件134 契約6(AC-134-6・9)— Agents の窓の Background の行の印(component プロジェクト・JSDOM)。
 *
 * ## 配線に求める契約(test-writer の推奨。SessionsPanel.req134.wiring.test.ts と同じ)
 * - 場所の欄 `agent-place-<key>` の `Background` の語を `<span data-testid="background-word-<key>"
 *   style:color="var(--color-background-session)">` で包み、先頭に `BackgroundMark`(`data-testid="background-mark-<key>"`・12px)を置く。
 *   場所の欄の文字(textContent)と Copy の文は変えない
 * - この部品の `<style>` には新しいトークンを書かない(issue979 のテストが固定)。色は要素の style で付ける(状態の文字と同じ書き方)
 * - この窓には `+page.svelte` の sprite が無いので、印は `<use href="#i-…">` でなく、その場の path で描く
 *
 * 実装の前に赤になる理由: 印の要素が無い。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin } from '$lib/agents/snapshot';

const NOW = 1_797_000_000_000;

function row(key: string, origin: Record<string, unknown>, name = 'fix-tests'): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: origin as unknown as Origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: '~/w/proj',
		session_id: null,
		pid: 4100,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: { path: '/Users/me/w/proj', display_path: '~/w/proj' },
	} as AgentRow;
}

function machine(name: string, rows: AgentRow[], remote: boolean): MachineGroup {
	return {
		name,
		places: [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows }],
		remote: remote ? { phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 } : null,
		roots: [{ path: '/Users/me/w/proj', display_path: '~/w/proj', name: 'proj', parent_hint: null, waiting: 0, rows }],
	} as MachineGroup;
}

const ATTACHED = { place: 'tmux', tty: 'ttys003', session: 'vellis-1', background_id: '029608b3', pane_pid: 51234 };

function mount(local: AgentRow[], remote: AgentRow[] = []) {
	const snapshot = {
		machines: [machine('This Mac', local, false), ...(remote.length ? [machine('mini', remote, true)] : [])],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	} as unknown as AgentsSnapshot;
	const fn = () => vi.fn();
	render(AgentsWindowView, {
		props: {
			snapshot,
			alwaysOnTop: false,
			nowMs: NOW,
			onToggleAlwaysOnTop: fn(),
			onFocusSession: fn(),
			onMarkRead: fn(),
			onOpenRoot: fn(),
			sshHosts: null,
			onLoadSshHosts: fn(),
			onSetRemoteHosts: fn(),
		} as never,
	});
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const word = (key: string) => screen.queryByTestId(`background-word-${key}`);
const mark = (key: string) => screen.queryByTestId(`background-mark-${key}`);
const marked = () => [...document.querySelectorAll('[data-testid^="background-mark-"]')].map((el) => el.getAttribute('data-testid')!.slice('background-mark-'.length)).sort();

afterEach(cleanup);

describe('要件134 AC-134-6: Agents の窓の Background の行の印', () => {
	it('付いている行・付いていない行・ほかのマシンの行に出て、ほかの行には出ない', () => {
		mount(
			[
				row('pid:1', { place: 'background', tty: null, outside_tmux: true }),
				row('pid:2', ATTACHED),
				row('pid:3', { place: 'tmux', tty: 'ttys031', session: 'Background' }),
				row('pid:4', { place: 'tmux', tty: 'ttys012', session: 'vellis-3' }, 'agent view'),
				row('terminal:5', { place: 'vellis', session_id: 1, label: 'main', root_name: 'proj', tab_title: 'Background' }),
			],
			[row('remote:mini:bg:6', { place: 'background', tty: null }), row('remote:mini:pid:7', ATTACHED)]
		);
		expect(marked()).toEqual(['pid:1', 'pid:2', 'remote:mini:bg:6', 'remote:mini:pid:7']);
	});

	it('印は Background の文字のすぐ前で、文字も印も紫。場所の欄の文字と Outside tmux の札は今のまま', () => {
		mount([row('pid:1', { place: 'background', tty: null, outside_tmux: true }), row('pid:2', { ...ATTACHED, session: 'Background' }, 'nightly')]);
		for (const [key, before, after] of [['pid:1', '', ''], ['pid:2', 'tmux · Background · ', ' · ttys003']]) {
			const place = screen.getByTestId(`agent-place-${key}`);
			const w = word(key)!;
			expect(text(place), key).toBe(`${before}Background${after}`);
			expect(place.contains(w), key).toBe(true);
			expect(text(w), key).toBe('Background');
			const lead = document.createRange();
			lead.setStart(place, 0);
			lead.setEndBefore(w);
			expect(lead.toString().replace(/\s+/g, ' ').trim(), 'the last word, not the session’s name').toBe(before.trim());
			expect(w.firstElementChild, key).toBe(mark(key));
			for (const el of [w, mark(key)!]) expect(el.getAttribute('style') ?? '', key).toMatch(/(^|;)\s*color:\s*var\(--color-background-session\)/);
		}
		const tag = screen.getByTestId('agent-outside-tmux-pid:1');
		expect(text(tag)).toBe('Outside tmux');
		expect(screen.getByTestId('agent-place-pid:1').contains(tag)).toBe(false);
	});

	it('AC-134-9: 説明と読み上げの名前は Background session。絵はその場の path(sprite の無い窓でも見える)', () => {
		mount([row('pid:1', { place: 'background', tty: null })]);
		const el = mark('pid:1')!;
		expect([el.getAttribute('role'), el.getAttribute('aria-label'), el.getAttribute('title')]).toEqual(['img', 'Background session', 'Background session']);
		expect(el.querySelector('svg')!.getAttribute('width')).toBe('12');
		expect(el.querySelectorAll('svg path').length).toBeGreaterThan(0);
		expect(el.querySelector('use')).toBeNull();
	});
});
