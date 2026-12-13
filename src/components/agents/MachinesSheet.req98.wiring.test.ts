/**
 * 要件98 ステージ2 の受け入れテスト — 登録のシートを 1 つの部品にする(docs/requirements/req-98.md 契約10・11 / AC-98-7。
 * component プロジェクト・JSDOM)。
 *
 * 契約11「部品は要件94 のものを使い回す(2 つ作らない)」: Agents の窓の `Machines…` のシート(要件94 契約15 (s1))を
 * `src/components/agents/MachinesSheet.svelte` に取り出し、Agents の窓と書類の窓(File ▸ SSH Machines…・Dashboard の
 * Add SSH Machine…)が同じ部品を描く。中身と data-testid は要件94 のまま(`AgentsWindowView.req94-remote.wiring.test.ts` が
 * Agents の窓の側で引き続き確かめる)。
 *
 * **実装の前に赤になる理由**: `MachinesSheet.svelte` が無い(import が解けない)。
 *
 * ## implementer への契約(test-writer 決定 2026-12-10)
 * ```ts
 * // src/components/agents/MachinesSheet.svelte の props
 * sshHosts: SshHostList | null;              // null の間は machines-loading(要件94 と同じ)
 * onSetRemoteHosts: (hosts: string[]) => void;   // チェック・追加のたびに新しい一覧(要件94 の toggleHost の結果)
 * onDone: () => void;                         // Done で呼ぶ(開け閉めは使う側が持つ)
 * ```
 * - DOM: `section[data-testid="machines-sheet"]` の中に `machines-loading`(sshHosts が null)/ `machines-warning`・`machines-filter`・
 *   `machines-list`・`machine-entry-<host>`・`machine-check-<host>`(checkbox)・`machines-add-input`・`machines-add`・`machines-done`
 * - `data-testid="machines-sheet"` を書く .svelte は MachinesSheet.svelte だけ(AgentsWindowView は `<MachinesSheet` を描く=ページ配線の走査)
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - シートの開け閉め(Agents の窓の `sheetOpen`)は使う側に残し、部品は Done で `onDone` を呼ぶだけにする(書類の窓では File の
 *   知らせ・Dashboard のボタンの 2 つの入口から開くので、開いている状態はページが持つ)
 * - シートの説明の 1 行(要件94 は `Show Claude Code sessions on these ssh hosts.`)の言い方は縛らない(試用での確認項目)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import type { Component } from 'svelte';
import type { SshHostList } from '$lib/agents/snapshot';
import MachinesSheetModule from './MachinesSheet.svelte';

const MachinesSheet = MachinesSheetModule as unknown as Component<Record<string, unknown>>;

const hosts: SshHostList = {
	config_hosts: ['mac-mini', 'build-server', 'github.com', 'nas'],
	selected: ['build-server', 'nas'],
	warnings: [],
};

function renderSheet(props: Record<string, unknown> = {}) {
	const onSetRemoteHosts = vi.fn((_hosts: string[]) => {});
	const onDone = vi.fn(() => {});
	const result = render(MachinesSheet, { props: { sshHosts: hosts, onSetRemoteHosts, onDone, ...props } });
	return { ...result, onSetRemoteHosts, onDone };
}

const entryHosts = () =>
	[...document.querySelectorAll<HTMLElement>('[data-testid^="machine-entry-"]')].map((el) => el.dataset.testid!.slice('machine-entry-'.length));

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('AC-98-7・契約11: 要件94 と同じ中身のシート(1 つの部品)', () => {
	it('null の間は Loading・届いたら選んだもの → 残りの順にチェックボックス', async () => {
		const { rerender } = renderSheet({ sshHosts: null });
		expect(screen.getByTestId('machines-sheet')).toBeTruthy();
		expect(screen.getByTestId('machines-loading')).toBeTruthy();
		expect(screen.queryByTestId('machines-list')).toBeNull();
		await rerender({ sshHosts: hosts });
		expect(screen.queryByTestId('machines-loading')).toBeNull();
		expect(entryHosts()).toEqual(['build-server', 'nas', 'mac-mini', 'github.com']);
		for (const host of ['build-server', 'nas']) {
			const check = screen.getByTestId(`machine-check-${host}`) as HTMLInputElement;
			expect(check.type).toBe('checkbox');
			expect(check.checked, host).toBe(true);
		}
		expect((screen.getByTestId('machine-check-mac-mini') as HTMLInputElement).checked).toBe(false);
		expect(screen.getByTestId('machines-done').tagName).toBe('BUTTON');
	});

	it('チェックを外す・付けると onSetRemoteHosts(新しい一覧)', async () => {
		const { onSetRemoteHosts } = renderSheet();
		await fireEvent.click(screen.getByTestId('machine-check-build-server'));
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas']);
		await fireEvent.click(screen.getByTestId('machine-check-mac-mini'));
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['build-server', 'nas', 'mac-mini']);
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(2);
	});

	it('user@host:port を足せる・形の悪い入力では書かない', async () => {
		const { onSetRemoteHosts } = renderSheet();
		const input = screen.getByTestId('machines-add-input') as HTMLInputElement;
		const add = screen.getByTestId('machines-add') as HTMLButtonElement;
		expect(add.disabled).toBe(true);
		await fireEvent.input(input, { target: { value: 'bad host' } });
		expect(add.disabled).toBe(true);
		await fireEvent.click(add);
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		await fireEvent.input(input, { target: { value: 'alice@vps:2222' } });
		expect(add.disabled).toBe(false);
		await fireEvent.click(add);
		expect(onSetRemoteHosts).toHaveBeenCalledWith(['build-server', 'nas', 'alice@vps:2222']);
		expect(input.value).toBe('');
	});

	it('Filter で絞れる・警告を出す', async () => {
		renderSheet({ sshHosts: { ...hosts, warnings: ['agents.remoteHosts: dropped 1 element that is not a string'] } });
		expect(screen.getByTestId('machines-warning').textContent).toContain('agents.remoteHosts');
		await fireEvent.input(screen.getByTestId('machines-filter'), { target: { value: 'MINI' } });
		expect(entryHosts()).toEqual(['mac-mini']);
	});

	it('Done で onDone(開け閉めは使う側)', async () => {
		const { onDone, onSetRemoteHosts } = renderSheet();
		await fireEvent.click(screen.getByTestId('machines-done'));
		expect(onDone).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
	});
});
