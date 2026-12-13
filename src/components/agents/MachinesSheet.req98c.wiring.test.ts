/**
 * 要件98 ステージ2 周回3(code-review 1)の受け入れテスト — Machines のシートのフォーカスと Escape(component プロジェクト・JSDOM)。
 *
 * 書類の窓では、シートは Dashboard の上に開く。Dashboard は Escape を window の capture 段で受けて閉じるので、シートの背景で
 * 止めても間に合わない(code-review 1)。直し方(test-writer 決定 2026-12-10):
 * - シートは開いたらフォーカスを自分の中へ移す(File ▸ SSH Machines… から開いたときも Escape がシートに届くように)
 * - シートは window で Escape を受けて `onDone` を 1 回呼ぶ(フォーカスがシートの外にあっても)
 * - Dashboard は `sheetOpen` が true の間 Escape で閉じない(`Dashboard.req98-remote.wiring.test.ts` の周回3 の試験)。ページは
 *   シートを出す条件をそのまま `sheetOpen` に渡す(`dashboard-tmux-remote.page-wiring.acceptance.test.ts` の周回3 の試験)
 *
 * **実装の前に赤になる理由**: シートが開いてもフォーカスが動かない・Escape で `onDone` を呼ばない。
 *
 * ## implementer への契約
 * - マウントの後(と `sshHosts` が届いた後)、`document.activeElement` はシート(`[data-testid="machines-sheet"]`)の中。一覧が
 *   届いていれば Filter(`machines-filter`)。届く前はシートの要素そのもの(`tabindex="-1"`)など、シートの中のどれか
 * - `keydown` の `Escape`(`isComposing` でないもの)を window で受けて `onDone()` を 1 回。フォーカスがシートの中でも外でも 1 回だけ。
 *   ほかのキーでは呼ばない
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - Escape をシートの部品に持たせる(背景の要素の onkeydown ではなく window で受ける)。フォーカスがシートの外(body)にあっても
 *   閉じられ、Agents の窓のシートでも同じに働く(Agents の窓にはほかに Escape の受け手が無い)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick, type Component } from 'svelte';
import type { SshHostList } from '$lib/agents/snapshot';
import MachinesSheetModule from './MachinesSheet.svelte';

const MachinesSheet = MachinesSheetModule as unknown as Component<Record<string, unknown>>;

const hosts: SshHostList = { config_hosts: ['mac-mini', 'nas'], selected: ['nas'], warnings: [] };

async function renderSheet(props: Record<string, unknown> = {}) {
	const onSetRemoteHosts = vi.fn((_hosts: string[]) => {});
	const onDone = vi.fn(() => {});
	const result = render(MachinesSheet, { props: { sshHosts: hosts, onSetRemoteHosts, onDone, ...props } });
	await tick();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
	return { ...result, onSetRemoteHosts, onDone };
}

const sheet = () => screen.getByTestId('machines-sheet');
const insideSheet = () => document.activeElement !== null && sheet().contains(document.activeElement);

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('code-review 1: 開いたらフォーカスはシートの中', () => {
	it('一覧が届いていれば Filter にフォーカス', async () => {
		await renderSheet();
		expect(document.activeElement).toBe(screen.getByTestId('machines-filter'));
	});

	it('届く前もシートの中。届いた後もシートの中', async () => {
		const { rerender } = await renderSheet({ sshHosts: null });
		expect(insideSheet(), `focus is inside the sheet (got ${document.activeElement?.outerHTML.slice(0, 60)})`).toBe(true);
		await rerender({ sshHosts: hosts });
		await tick();
		await new Promise((r) => setTimeout(r, 0));
		expect(insideSheet()).toBe(true);
	});
});

describe('code-review 1: Escape はシートだけを閉じる(onDone を 1 回)', () => {
	it('フォーカスがシートの中で Escape → onDone 1 回', async () => {
		const { onDone } = await renderSheet();
		await fireEvent.keyDown(screen.getByTestId('machines-filter'), { key: 'Escape' });
		expect(onDone).toHaveBeenCalledTimes(1);
	});

	it('フォーカスがシートの外(body)でも Escape → onDone 1 回', async () => {
		const { onDone } = await renderSheet();
		(document.activeElement as HTMLElement | null)?.blur();
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		expect(onDone).toHaveBeenCalledTimes(1);
	});

	it('ほかのキーでは閉じない', async () => {
		const { onDone } = await renderSheet();
		await fireEvent.keyDown(screen.getByTestId('machines-filter'), { key: 'Enter' });
		await fireEvent.keyDown(document.body, { key: 'a' });
		expect(onDone).not.toHaveBeenCalled();
	});
});
