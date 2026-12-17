/**
 * Issue #1048 の受け入れテスト — AC8 の ssh の root のホスト `rootSshHost`・`windowSshHost`(unit プロジェクト)
 *
 * 正本= GitHub Issue #1048 と、loop-item が推奨の案で決めた受け入れ基準(全文= src-tauri/tests/acceptance_issue1048.rs の頭)。
 * - AC8 ssh の root から取るホスト(Rust の `root_ssh_host`、TS の `rootSshHost`)は、host を `sanitizeUntrustedText` に通した値にする。
 *   長さで切らない。通した結果が空なら null(タイトルに ssh の部分を付けない)。user・port を落とす規則・IPv6 の角括弧は今までどおり。
 *   例 `ssh://ev\u{202E}il/srv/docs` → `docs — ssh: evil`。フォーカスのタブのホスト(focused)は今までどおり
 *
 * ## implementer への契約(test-writer 決定 2026-12-14)
 * - `src/lib/layout/ssh-title.ts` の `rootSshHost` は、今の規則で host を取ったあと `sanitizeUntrustedText`(`src/lib/untrusted-text.ts`)
 *   に通し、空なら null。user は今までどおり null。`windowSshHost` は今までどおり focused を先に(focused はそのまま返す)
 * - Rust と同じ答えであることは、Rust と同じ fixture `src-tauri/tests/fixtures/issue1048/root-ssh-host-cases.json` で見る
 *
 * ## 赤の源(実装の前)
 * `rootSshHost` がホストを生のまま返すので、sanitized の組が値で赤。import を見る検査も赤。unchanged の組と focused の検査は
 * 実装の前から緑(変えない答えの守り)。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rootSshHost, windowSshHost, windowTitleWithSsh, type SshHost } from '$lib/layout/ssh-title';
import { windowTitleFor } from '$lib/layout/title-bar';

const FIXTURES = resolve(__dirname, '../../../src-tauri/tests/fixtures/issue1048');
const fixture = (name: string) => JSON.parse(readFileSync(resolve(FIXTURES, name), 'utf-8'));
const SSH_TITLE_PATH = resolve(__dirname, 'ssh-title.ts');

type HostCase = { group: 'unchanged' | 'sanitized'; root: string | null; host: string | null };
type TitleCase = { group: 'unchanged' | 'sanitized'; root: string | null; title: string };
const data = fixture('root-ssh-host-cases.json') as { hosts: HostCase[]; titles: TitleCase[] };
type Case = { note: string; input: string; expected: string };
const sanitizeCases: Case[] = fixture('untrusted-text-cases.json').cases;

/** テストの名前に見えない文字をそのまま出さない(\uXXXX で書く)。 */
const label = (root: string | null) =>
	root === null ? 'null' : JSON.stringify(root).replace(/[^\x20-\x7e]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase()}}`);

/** 制御文字(Cc)・向きを変える文字・見えない文字(Rust の sanitize_untrusted_text が必ず落とす文字)。 */
const NEVER_SHOWN = /[\u0000-\u001f\u007f-\u009f\u00AD\u061C\u200B\u200E\u200F\u2028-\u202E\u2060\u2066-\u2069\uFEFF]/;

/** 帯の文字(+page.svelte と同じ式。フォーカスのタブに ssh が無いとき)。 */
const bandTitle = (root: string | null, focused: SshHost | null = null) =>
	windowTitleWithSsh(windowTitleFor(root), windowSshHost(root, focused));

const hosts = (group: HostCase['group']) => data.hosts.filter((c) => c.group === group).map((c) => [label(c.root), c] as const);
const titles = (group: TitleCase['group']) => data.titles.filter((c) => c.group === group).map((c) => [label(c.root), c] as const);

describe('AC8: ssh の root のホストは sanitize した値(長さで切らない・空なら null)', () => {
	test.each(hosts('sanitized'))('rootSshHost(%s)', (_label, c) => {
		const want = c.host === null ? null : { host: c.host, user: null };
		expect(rootSshHost(c.root)).toEqual(want);
		expect(windowSshHost(c.root, null)).toEqual(want);
	});

	test.each(titles('sanitized'))('帯の文字: %s', (_label, c) => {
		expect(bandTitle(c.root)).toBe(c.title);
	});

	test('例: ssh://ev\\u{202E}il/srv/docs → docs — ssh: evil', () => {
		expect(bandTitle('ssh://ev\u202Eil/srv/docs')).toBe('docs — ssh: evil');
	});

	test('fixture のどの入力をホストにしても、sanitize の答え(空なら null)', () => {
		for (const c of sanitizeCases) {
			if (/[/@:[\]]/.test(c.input)) continue;
			const root = `ssh://${c.input}/srv/docs`;
			const got = rootSshHost(root);
			expect(got, c.note).toEqual(c.expected === '' ? null : { host: c.expected, user: null });
			if (got !== null) expect(got.host, c.note).not.toMatch(NEVER_SHOWN);
		}
	});

	test('ssh-title.ts は sanitizeUntrustedText(src/lib/untrusted-text.ts の双子)を使う', () => {
		const src = readFileSync(SSH_TITLE_PATH, 'utf-8');
		expect(src).toMatch(
			/import\s*\{[^}]*\bsanitizeUntrustedText\b[^}]*\}\s*from\s*['"](\$lib\/untrusted-text|\.\.\/untrusted-text)['"]/
		);
	});
});

describe('AC8: 今までの答えは変わらない(user・port を落とす・IPv6 の角括弧・長さで切らない・focused はそのまま)', () => {
	test.each(hosts('unchanged'))('rootSshHost(%s)', (_label, c) => {
		const want = c.host === null ? null : { host: c.host, user: null };
		expect(rootSshHost(c.root)).toEqual(want);
		expect(windowSshHost(c.root, null)).toEqual(want);
	});

	test.each(titles('unchanged'))('帯の文字: %s', (_label, c) => {
		expect(bandTitle(c.root)).toBe(c.title);
	});

	test('フォーカスのタブのホストは、root のホストより先に、そのまま返る', () => {
		const focused: SshHost = { host: 'other', user: 'bob' };
		expect(windowSshHost('ssh://ev\u202Eil/srv/docs', focused)).toEqual(focused);
		expect(windowSshHost('/Users/x/notes', focused)).toEqual(focused);
		expect(bandTitle('ssh://ev\u202Eil/srv/docs', focused)).toBe('docs — ssh: other');
	});
});
