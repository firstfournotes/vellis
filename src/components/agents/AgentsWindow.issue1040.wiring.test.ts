/**
 * Issue #1040 の受け入れテスト(呼ぶ側・Agents の窓)— Agents の窓のページ `src/routes/agents/+page.svelte` と `AgentsWindowView` が、
 * Machines のシートに `agents_set_remote_hosts` の Promise を渡し、保存に失敗したらシートが欄の文字列を残して失敗の 1 行を出せること
 * (契約 C4。component プロジェクト・JSDOM)。
 * 部品の振る舞い(C1〜C3・C5)は `./MachinesSheet.issue1040.wiring.test.ts`、文書の窓の +page.svelte は
 * `src/lib/issue1040-set-remote-hosts.page-wiring.acceptance.test.ts`。
 *
 * ## implementer への契約(呼ぶ側)
 * - `src/routes/agents/+page.svelte` の `onSetRemoteHosts`(今の `setRemoteHosts`)は、`invoke('agents_set_remote_hosts', { hosts })` の
 *   Promise を返す。失敗したら、その Promise は command のエラー(文字列)で reject する。一覧の読み直し(`agents_ssh_hosts`)は成功・
 *   失敗どちらでも今までどおり行う
 * - `AgentsWindowView.svelte` は、`onSetRemoteHosts` が返したものをそのままシートに返す(今の `(hosts) => onSetRemoteHosts?.(hosts)` の
 *   形で足りる。prop の型は Promise を返す関数も受ける)
 * - チェックボックスの切り替えの失敗はメッセージを出さず、unhandled rejection も出さない
 *
 * ## このテストの土台
 * `./AgentsWindowPage.req106.wiring.test.ts` と同じ差し替え(`$lib/ipc`・`$lib/events`・`@tauri-apps/api/window`・`$lib/theme`)。部品・
 * `$lib/agents/snapshot` は本物。`invoke` の作り物は `agents_set_remote_hosts` の答え(成功・失敗)をテストごとに決める。作り物は `vi.fn` で
 * 包まない(vitest の spy は返した Promise に `then` を付けるので、unhandled rejection を確かめられなくなる)。
 *
 * ## 実装の前に赤になるテストと、今も緑の守り(直す前のコード 3dae63d9 で流して確かめた)
 * **赤(理由=未実装)**: ページの `setRemoteHosts` が `void invoke(…).catch(() => {})` で何も返さず、シートも Promise を待たないので、
 * 「保存に失敗したら」の 2 本(ページ・View)と「保存が成功したら」の 1 本(待つ間に欄が残る)の 3 本が赤。
 * **今も緑(守り)**: チェックボックスの失敗の 1 本(今のページは reject を握りつぶすので unhandled rejection は出ない。直した後に
 * シートの取り込みが抜けると赤になる)。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - Agents の窓の経路は、ページを JSDOM に載せて確かめる(ページ → AgentsWindowView → MachinesSheet を本物で通す)。View だけの確かめも
 *   1 本足す(ページを経ずに View が Promise を返すこと)
 * - 読み直しは「保存の後に `agents_ssh_hosts` がもう 1 回呼ばれる」で見る(関数の名前 `loadSshHosts` は縛らない)
 */
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

import type { SshHostList } from '$lib/agents/snapshot';

type Args = Record<string, unknown> | undefined;
type Handler = (event: { payload: unknown }) => void;

/** 本物の `agents_set_remote_hosts` が settings.json を書けないときの理由(src-tauri/src/settings.rs の `set_remote_hosts`)。 */
const WRITE_FAILED = 'Settings file could not be written (Permission denied (os error 13))';
const HOST = 'gate1040@127.0.0.1:9';
const SSH_HOSTS: SshHostList = { config_hosts: ['mac-mini', 'nas'], selected: ['nas'], warnings: [] };

const calls: Array<{ cmd: string; args: Args }> = [];
/** `agents_set_remote_hosts` の答え(各テストが入れ替える)。 */
let setAnswer: (args: Args) => Promise<unknown> = async (args) => args?.hosts;

// `vi.fn` で包まない(上の「このテストの土台」)。
const invoke = (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
	calls.push({ cmd, args });
	if (cmd === 'agents_set_remote_hosts') return setAnswer(args);
	if (cmd === 'agents_ssh_hosts') return Promise.resolve(structuredClone(SSH_HOSTS));
	if (cmd === 'agents_root_windows') return Promise.resolve([]);
	return Promise.resolve(undefined);
};
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

vi.mock('$lib/events', () => ({
	listen: async (_event: string, _handler: Handler) => () => {},
}));

vi.mock('@tauri-apps/api/window', async (orig) => {
	const actual = (await orig()) as Record<string, unknown>;
	const fake = {
		label: 'agents',
		isAlwaysOnTop: async () => false,
		onFocusChanged: async () => () => {},
		listen: async () => () => {},
		emit: async () => undefined,
	};
	return { ...actual, getCurrentWindow: () => fake };
});

// `$lib/theme` は shiki を引き込む。ページが使う 2 つだけを置く。
vi.mock('$lib/theme', () => ({
	applyTheme: vi.fn(),
	registerThemeChangedListener: vi.fn(async () => () => {}),
}));

import AgentsPage from '../../routes/agents/+page.svelte';
import AgentsWindowView from './AgentsWindowView.svelte';

// --- 時間と、unhandled rejection --------------------------------------------------------------------

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
async function settle() {
	for (let i = 0; i < 3; i++) {
		for (let j = 0; j < 8; j++) await Promise.resolve();
		await tick();
		await flushAsync();
	}
	await tick();
}

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => {
	unhandled.push(reason);
};

beforeEach(() => {
	calls.length = 0;
	setAnswer = async (args) => args?.hosts;
	unhandled.length = 0;
	process.on('unhandledRejection', onUnhandled);
});

afterEach(() => {
	process.off('unhandledRejection', onUnhandled);
	cleanup();
});

async function expectNoUnhandledRejection(when: string) {
	await settle();
	expect(unhandled.map(String), `${when}: no unhandled rejection`).toEqual([]);
}

// --- 操作 --------------------------------------------------------------------------------------------

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const addInput = () => screen.getByTestId<HTMLInputElement>('machines-add-input');
const errorLines = () => screen.queryAllByTestId('machines-add-error');

function plainEnter(): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true });
	Object.defineProperty(event, 'keyCode', { get: () => 13 });
	Object.defineProperty(event, 'which', { get: () => 13 });
	return event;
}

async function type(input: HTMLInputElement, value: string) {
	input.focus();
	input.value = value;
	input.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText', isComposing: false }));
	await tick();
}

/** Agents の窓のページを載せ、Machines… を押してシートの一覧が届くまで待つ。 */
async function openSheetOnPage() {
	render(AgentsPage, { props: { data: { theme: null } } as never });
	await waitFor(() => expect(screen.getByTestId('agents-machines')).toBeTruthy());
	await settle();
	screen.getByTestId('agents-machines').click();
	await waitFor(() => expect(addInput()).toBeTruthy());
	await settle();
}

interface Deferred {
	promise: Promise<unknown>;
	resolve: (value?: unknown) => void;
	reject: (reason: unknown) => void;
}
function deferred(): Deferred {
	let resolve!: (value?: unknown) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<unknown>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// Agents の窓のページ
// ---------------------------------------------------------------------------

describe('Issue #1040 C4: Agents の窓(routes/agents/+page.svelte → AgentsWindowView → MachinesSheet)', () => {
	it('保存(agents_set_remote_hosts)に失敗したら、欄の文字列が残り、command のエラーが失敗の 1 行に出る。一覧は読み直す', async () => {
		setAnswer = () => Promise.reject(WRITE_FAILED);
		await openSheetOnPage();
		const readsBefore = of('agents_ssh_hosts').length;
		await type(addInput(), HOST);
		addInput().dispatchEvent(plainEnter());
		await settle();
		expect(of('agents_set_remote_hosts').map((c) => c.args), 'the page saves the list with the added host').toEqual([{ hosts: ['nas', HOST] }]);
		await waitFor(() => expect(errorLines()).toHaveLength(1));
		expect(addInput().value, 'the text stays in the field').toBe(HOST);
		expect(errorLines()[0]!.textContent?.trim(), "the line is the command's error").toBe(WRITE_FAILED);
		expect(of('agents_ssh_hosts').length, 'the list is read again after the failed save').toBe(readsBefore + 1);
		await expectNoUnhandledRejection('the failed save on the Agents window');
	});

	it('保存が成功したら、resolve するまで欄は残り、resolve したら空になる。失敗の行は出ない。一覧は読み直す', async () => {
		const save = deferred();
		setAnswer = () => save.promise;
		await openSheetOnPage();
		const readsBefore = of('agents_ssh_hosts').length;
		await type(addInput(), HOST);
		addInput().dispatchEvent(plainEnter());
		await settle();
		expect(of('agents_set_remote_hosts')).toHaveLength(1);
		expect(addInput().value, 'while the save is pending, the text stays').toBe(HOST);
		save.resolve(['nas', HOST]);
		await settle();
		await waitFor(() => expect(addInput().value).toBe(''));
		expect(errorLines()).toHaveLength(0);
		expect(of('agents_ssh_hosts').length, 'the list is read again after the save').toBe(readsBefore + 1);
		await expectNoUnhandledRejection('the save on the Agents window');
	});

	it('(守り)チェックボックスの保存に失敗しても、メッセージを出さず、unhandled rejection も出さない。一覧は読み直す', async () => {
		setAnswer = () => Promise.reject(WRITE_FAILED);
		await openSheetOnPage();
		const readsBefore = of('agents_ssh_hosts').length;
		screen.getByTestId<HTMLInputElement>('machine-check-nas').click();
		await settle();
		expect(of('agents_set_remote_hosts').map((c) => c.args)).toEqual([{ hosts: [] }]);
		expect(errorLines()).toHaveLength(0);
		expect(of('agents_ssh_hosts').length).toBe(readsBefore + 1);
		await expectNoUnhandledRejection('the checkbox on the Agents window');
	});
});

// ---------------------------------------------------------------------------
// AgentsWindowView だけ
// ---------------------------------------------------------------------------

describe('Issue #1040 C4: AgentsWindowView は onSetRemoteHosts の Promise をそのままシートに返す', () => {
	it('onSetRemoteHosts が reject する Promise を返したら、シートに失敗の 1 行が出て、欄の文字列が残る', async () => {
		const saved: string[][] = [];
		const onSetRemoteHosts = (list: string[]) => {
			saved.push([...list]);
			return Promise.reject(new Error(WRITE_FAILED));
		};
		render(AgentsWindowView, {
			props: {
				snapshot: null,
				alwaysOnTop: false,
				nowMs: 1_796_400_000_000,
				onToggleAlwaysOnTop: () => {},
				onFocusSession: () => {},
				onMarkRead: () => {},
				sshHosts: structuredClone(SSH_HOSTS),
				onLoadSshHosts: () => {},
				onSetRemoteHosts,
			} as never,
		});
		await settle();
		screen.getByTestId('agents-machines').click();
		await settle();
		await type(addInput(), HOST);
		addInput().dispatchEvent(plainEnter());
		await settle();
		expect(saved).toEqual([['nas', HOST]]);
		expect(addInput().value).toBe(HOST);
		expect(errorLines()).toHaveLength(1);
		expect(errorLines()[0]!.textContent?.trim()).toBe(WRITE_FAILED);
		await expectNoUnhandledRejection('AgentsWindowView');
	});
});
