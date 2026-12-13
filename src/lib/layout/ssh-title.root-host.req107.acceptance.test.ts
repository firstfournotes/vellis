/**
 * 要件107 の受け入れテスト AC-107-8(#1008・docs/requirements/req-107.md「3 の追補」4〜6)— ssh の root の窓は、ターミナルの
 * タブが無くても、帯(と窓の名前)を `<今の名前> — ssh: <root のホスト>` にする。この file はページ側の純関数(unit プロジェクト)。
 * 帯の配線は `ssh-title.page-wiring.req107.acceptance.test.ts`(同じ名前の describe「AC-107-8」)、Rust 側は
 * `src-tauri/tests/acceptance_req107_root_host.rs`。
 *
 * ## 作りの形(test-writer が決めた 2026-12-13。Rust の root_ssh_host / window_ssh_host と同じ規則)
 *
 * ```ts
 * // src/lib/layout/ssh-title.ts に足す
 * // ssh の root(`ssh://[user@]host[:port]/path`)のホスト。利用者とポートは捨てる(user は null)。IPv6 は角括弧ごと。
 * // ssh の root でない(file:// ・素のパス)・null(履歴の選択の画面)・ホストが空なら null。
 * export function rootSshHost(root: string | null): SshHost | null;
 * // 帯に足すホスト: フォーカスのタブの ssh のホストがあればそれ、無ければ root のホスト(契約3 の追補 5)。
 * export function windowSshHost(root: string | null, focused: SshHost | null): SshHost | null;
 * ```
 *
 * 帯は `windowTitleWithSsh(windowTitleFor(<root>), windowSshHost(<同じ root>, <フォーカスのタブのホスト>))`。
 * `windowTitleFor`・`windowTitleWithSsh` の答えは変えない(3 の追補 6)。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - root のホストの user は null(利用者は帯に出さない。持たなければ漏れようがない)
 * - root が null でフォーカスのホストがある組は決めない(ページは Dashboard の間 focused を null にする)
 * - 戻れる Dashboard(Go ▸ Dashboard。rootPicker.returnable)の間は、帯の名前が root の名前のままなので、root のホストも付ける
 *   (窓の名前は Rust の root から作るので、そちらも付く。帯と窓の名前を同じ文字にする=契約3 の 2)。戻る先の無い Dashboard
 *   (root が null)では付けない
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rootSshHost, windowSshHost, windowTitleWithSsh, type SshHost } from './ssh-title';
import { windowTitleFor } from './title-bar';

const host = (h: string, user: string | null = null): SshHost => ({ host: h, user });

/** 帯の文字(+page.svelte の `<TitleBar title={…}>` と同じ組み立て)。 */
const band = (root: string | null, focused: SshHost | null) =>
	windowTitleWithSsh(windowTitleFor(root), windowSshHost(root, focused));

const SEPARATOR = ' — ssh: ';
const count = (s: string, part: string) => s.split(part).length - 1;

describe('AC-107-8 契約3 の追補 4: root のホストは authority のホストの部分だけ(利用者・ポートは出さない)', () => {
	test.each([
		['ssh://mini/home/alice/notes', 'mini'],
		['ssh://alice@mini/home/alice/notes', 'mini'],
		['ssh://alice@mini:2222/home/alice/notes', 'mini'],
		['ssh://mini:2222/srv/docs', 'mini'],
		['ssh://mini/', 'mini'],
		['ssh://mini.example.com/notes', 'mini.example.com'],
		['ssh://alice@mini.example.com:22/notes/', 'mini.example.com'],
		['ssh://[::1]/home/a/notes', '[::1]'],
		['ssh://[::1]:2222/home/a/notes', '[::1]'],
		['ssh://alice@[::1]:2222/home/a/notes', '[::1]'],
		['ssh://vellis-e2e/private/tmp/vgate-x/sshd/root', 'vellis-e2e']
	])('rootSshHost(%j) = { host: %j, user: null }', (root, want) => {
		expect(rootSshHost(root)).toEqual({ host: want, user: null });
	});

	test.each([
		[null],
		[''],
		['file:///Users/a/product-vellis'],
		['file:///Users/a/product-vellis/'],
		['file:///'],
		['/Users/a/docs'],
		['docs/notes'],
		['file:///Users/a/ssh:/mini'],
		['ssh:///home/a/notes']
	])('rootSshHost(%j) = null(ssh の root でない・ホストが空)', (root) => {
		expect(rootSshHost(root)).toBeNull();
	});
});

describe('AC-107-8 契約3 の追補 5: フォーカスのタブの ssh のホストが優先', () => {
	const sshRoot = 'ssh://alice@mini:2222/home/alice/notes';
	const localRoot = 'file:///Users/a/product-vellis';

	test('フォーカスのタブの ssh があれば、それ(root のホストより先)', () => {
		expect(windowSshHost(sshRoot, host('other', 'bob'))).toEqual(host('other', 'bob'));
	});
	test('フォーカスのタブに ssh が無ければ root のホスト', () => {
		expect(windowSshHost(sshRoot, null)).toEqual(host('mini'));
	});
	test('ローカルの root はフォーカスのタブの ssh だけ(AC-107-4 のまま)', () => {
		expect(windowSshHost(localRoot, host('mini', 'alice'))).toEqual(host('mini', 'alice'));
		expect(windowSshHost(localRoot, null)).toBeNull();
	});
	test('root が無い(戻る先の無い Dashboard)なら付けない', () => {
		expect(windowSshHost(null, null)).toBeNull();
	});
});

/**
 * `src-tauri/tests/acceptance_req107_root_host.rs` の `ac107_8_window_title_for_root_matches_the_page` と同じ表(帯と窓の名前が
 * 同じ文字=契約3 の 2)。片方を変えるときは両方を変える(下の突き合わせが見張る)。
 */
const ROOT_TITLE_CASES: Array<[string | null, SshHost | null, string]> = [
	// ssh の root: ターミナルが無くても root のホストが付く。利用者・ポートは出さない。
	['ssh://mini/home/alice/notes', null, 'notes — ssh: mini'],
	['ssh://alice@mini:2222/home/alice/notes', null, 'notes — ssh: mini'],
	['ssh://alice@mini/home/alice/notes/', null, 'notes — ssh: mini'],
	['ssh://mini:2222/srv/docs', null, 'docs — ssh: mini'],
	['ssh://mini/', null, 'vellis — ssh: mini'],
	['ssh://[::1]:2222/home/a/notes', null, 'notes — ssh: [::1]'],
	['ssh://mini.example.com/notes', null, 'notes — ssh: mini.example.com'],
	// フォーカスのタブの ssh が優先・`— ssh:` は 1 つ。
	['ssh://alice@mini:2222/home/alice/notes', host('other', 'bob'), 'notes — ssh: other'],
	['ssh://mini/home/alice/notes', host('mini', 'alice'), 'notes — ssh: mini'],
	['ssh://vellis-e2e/tmp/sshd/root', host('127.0.0.1', 'alice'), 'root — ssh: 127.0.0.1'],
	// ローカルの root は今のまま(フォーカスのタブの ssh だけ)。
	['file:///Users/a/product-vellis', null, 'product-vellis'],
	['file:///Users/a/product-vellis', host('mini', 'alice'), 'product-vellis — ssh: mini'],
	['/Users/a/docs', null, 'docs'],
	['file:///', null, 'vellis'],
	// 戻る先の無い Dashboard(root が無い): 付けない。
	[null, null, 'vellis']
];

describe('AC-107-8 契約3 の追補 4〜6: 帯の文字(Rust の window_title_for_root と同じ表)', () => {
	test.each(ROOT_TITLE_CASES)('band(%j, %j) = %j', (root, focused, want) => {
		const got = band(root, focused);
		expect(got).toBe(want);
		expect(count(got, SEPARATOR)).toBeLessThanOrEqual(1);
		for (const leak of ['alice', 'bob', '@', '2222']) expect(got).not.toContain(leak);
	});

	test('ssh の root では `— ssh:` がちょうど 1 つ(フォーカスのホストがあっても無くても)・今の名前は windowTitleFor のまま', () => {
		const roots = ['ssh://mini/', 'ssh://mini/home/a/notes', 'ssh://alice@mini:2222/home/a/notes', 'ssh://[::1]:2222/x/y'];
		for (const root of roots) {
			for (const focused of [null, host('focus-host', 'carol')]) {
				const got = band(root, focused);
				expect(count(got, SEPARATOR), `${root} / ${JSON.stringify(focused)}: ${got}`).toBe(1);
				expect(got.startsWith(windowTitleFor(root))).toBe(true);
			}
		}
	});

	test('今の関数の答えは変わらない(3 の追補 6): windowTitleFor は ssh の root でもフォルダ名だけ・windowTitleWithSsh(x, null) は x', () => {
		expect(windowTitleFor('ssh://alice@mini:2222/home/alice/notes')).toBe('notes');
		expect(windowTitleFor('ssh://mini/')).toBe('vellis');
		expect(windowTitleWithSsh('notes', null)).toBe('notes');
	});

	test('表は Rust の表と同じ(acceptance_req107_root_host.rs に同じ root と同じ答えがある)', () => {
		const rust = readFileSync(resolve(__dirname, '../../../src-tauri/tests/acceptance_req107_root_host.rs'), 'utf-8');
		const start = rust.indexOf('fn ac107_8_window_title_for_root_matches_the_page');
		expect(start, 'the Rust table is there').toBeGreaterThanOrEqual(0);
		const table = rust.slice(start, rust.indexOf('\n}\n', start));
		for (const [root, focused, want] of ROOT_TITLE_CASES) {
			const rootLit = root === null ? 'None' : `Some("${root}")`;
			const line = table.split('\n').find((l) => l.includes(`(${rootLit},`) && l.includes(`"${want}"`) && l.includes(focused === null ? ', None,' : 'Some(&'));
			expect(line, `the Rust table has (${rootLit}, ${focused === null ? 'None' : focused.host}, "${want}")`).toBeDefined();
		}
		const rustRows = table.split('\n').filter((l) => /^\s*\((None|Some\(")/.test(l)).length;
		expect(rustRows, 'the two tables have the same number of rows').toBe(ROOT_TITLE_CASES.length);
	});
});
