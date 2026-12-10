/**
 * 要件94 段階1(Agents の窓)の受け入れテスト — StatusBar の待ちの数(AC-94-10・契約10。component プロジェクト・`StatusBar.svelte` を JSDOM に単体マウント)。
 * docs/requirements/req-94.md 契約10。配線は docs/requirements/req-94-interfaces.md §4.4(implementer はこれに従う)。
 *
 * 判定するもの:
 * - マウントで `subscribeAgentsSnapshot` を 1 回呼ぶ。待ちが 0 のときは `status-waiting` の要素そのものが無い(既存の StatusBar.wiring.test.ts の
 *   「footer に <button> が無い」は緑のまま)
 * - 待ちが n > 0 の snapshot を受けると `<button data-testid="status-waiting">n waiting</button>` が出て、押すと `invoke('agents_show_window')`
 * - 0 に戻ると消える。unmount で購読を解く
 *
 * ## スタブの設計
 * - `$lib/agents/snapshot` は `subscribeAgentsSnapshot` だけ差し替え(購読の関数を捕まえてテストから snapshot を流す)。ほかは実物
 * - `$lib/ipc` と `$lib/buildInfo` は StatusBar.wiring.test.ts と同じく差し替え
 *
 * ## 赤の源
 * `$lib/agents/snapshot` が無いので `importOriginal` で赤。実装前は `status-waiting` も出ない。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';

const { subscribers, unsubscribe } = vi.hoisted(() => ({
	subscribers: [] as Array<(snapshot: unknown) => void>,
	unsubscribe: vi.fn(),
}));

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/buildInfo', () => ({
	getBuildInfo: vi.fn(async () => ({
		version: '0.0.0',
		buildNumber: '1',
		buildTime: '2026-12-04T00:00:00Z',
		channel: 'dev',
		flags: {},
	})),
}));
vi.mock('$lib/agents/snapshot', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/agents/snapshot')>();
	return {
		...actual,
		subscribeAgentsSnapshot: vi.fn(async (cb: (snapshot: unknown) => void) => {
			subscribers.push(cb);
			return unsubscribe;
		}),
	};
});

import StatusBar from './StatusBar.svelte';
import { invoke } from '$lib/ipc';
import { subscribeAgentsSnapshot } from '$lib/agents/snapshot';
import { windowState } from '../stores/window-state.svelte';

const ROOT = 'file:///Users/x/notes';
const bar = () => document.querySelector('footer.status-bar') as HTMLElement;

function snapshot(waiting: number) {
	return {
		machines: [{ name: 'This Mac', places: [] }],
		waiting_count: waiting,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: null,
		generated_at_ms: 0,
	};
}

async function deliver(waiting: number) {
	await waitFor(() => expect(subscribers.length).toBeGreaterThan(0));
	for (const cb of subscribers) cb(snapshot(waiting));
}

beforeEach(() => {
	windowState.applyRoot(ROOT, [], false);
	subscribers.length = 0;
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('AC-94-10: the StatusBar shows how many sessions wait and opens the Agents window', () => {
	it('subscribes once and shows nothing while nobody waits (no <button> in the footer)', async () => {
		render(StatusBar);
		await waitFor(() => expect(subscribeAgentsSnapshot).toHaveBeenCalledTimes(1));
		expect(screen.queryByTestId('status-waiting')).toBeNull();
		await deliver(0);
		expect(screen.queryByTestId('status-waiting')).toBeNull();
		expect(bar().querySelectorAll('button')).toHaveLength(0);
		expect(bar().querySelector('.status-root')?.textContent).toContain('/Users/x/notes');
	});

	it('"2 waiting" appears as a button when two sessions wait; pressing it invokes agents_show_window', async () => {
		render(StatusBar);
		await deliver(2);
		const waiting = await screen.findByTestId('status-waiting');
		expect(waiting.tagName).toBe('BUTTON');
		expect(waiting.textContent?.trim()).toBe('2 waiting');
		expect(bar().contains(waiting)).toBe(true);
		await fireEvent.click(waiting);
		expect(invoke).toHaveBeenCalledWith('agents_show_window');
		expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'agents_show_window')).toHaveLength(1);
	});

	it('updates with each snapshot and disappears at 0', async () => {
		render(StatusBar);
		await deliver(1);
		expect((await screen.findByTestId('status-waiting')).textContent?.trim()).toBe('1 waiting');
		await deliver(3);
		await waitFor(() => expect(screen.getByTestId('status-waiting').textContent?.trim()).toBe('3 waiting'));
		await deliver(0);
		await waitFor(() => expect(screen.queryByTestId('status-waiting')).toBeNull());
		expect(bar().querySelectorAll('button')).toHaveLength(0);
	});

	it('unmount releases the subscription', async () => {
		const { unmount } = render(StatusBar);
		await deliver(1);
		await screen.findByTestId('status-waiting');
		unmount();
		await waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1));
	});
});
