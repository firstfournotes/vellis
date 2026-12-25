/**
 * 要件131 の受け入れテスト — リンクを 1 回だけブラウザで開く押し方の判定(docs/requirements/req-131.md 契約2 の 1〜3・2026-12-23。unit)
 *
 * 見る AC: **AC-131-4・5** の判定の部分。部品のクリックは `src/components/Viewer.req131-link.wiring.test.ts`・
 * `TerminalView.req131.wiring.test.ts`。
 *
 * ## 実装が満たす口(オーケストレーターの取り決め 4)
 *
 * ```ts
 * // --- src/lib/external-link.ts に足す(linkOpensInWebTab・openLinkInWebTab・setExternalLinkTarget は変えない)
 * /** Git のホストの URL か(要件99 契約1 で Web のタブと決まる URL)。登録された口の remoteWebUrl を使い、登録が無ければ remote なし。 *\/
 * export function isGitHostLink(url: string): boolean;
 * /** 契約2 の 1: Command と Option の両方が押され、Git のホストの URL なら true(呼ぶ側は openUrl(url) だけを呼ぶ)。 *\/
 * export function opensInBrowserByModifier(url: string, event: { metaKey: boolean; altKey: boolean }): boolean;
 * ```
 *
 * ## 実装前の見立て(赤の理由)
 * 2 つの関数が無い(`fn(…) is not exported yet`)。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as externalLink from './external-link';

const { linkOpensInWebTab, setExternalLinkTarget } = externalLink;
type Modifiers = { metaKey: boolean; altKey: boolean };

/** まだ無い export を、1 件ごとの赤にする(import で全件が落ちないように)。 */
function exported<F>(name: string): F {
	const fn = (externalLink as unknown as Record<string, unknown>)[name];
	if (typeof fn !== 'function') throw new Error(`src/lib/external-link.ts: ${name}(…) is not exported yet (要件131)`);
	return fn as F;
}
const isGitHostLink = (url: string) => exported<(url: string) => boolean>('isGitHostLink')(url);
const byModifier = (url: string, event: Modifiers) => exported<(url: string, event: Modifiers) => boolean>('opensInBrowserByModifier')(url, event);

const BOTH: Modifiers = { metaKey: true, altKey: true };
const OTHERS: Modifiers[] = [
	{ metaKey: false, altKey: false },
	{ metaKey: true, altKey: false },
	{ metaKey: false, altKey: true }
];

/** 要件99 の振り分けの表(remote・url・web / browser)。 */
const rows = readFileSync(resolve(__dirname, '../../src-tauri/tests/fixtures/req99_link_route.tsv'), 'utf8')
	.split('\n')
	.filter((l) => l.trim() !== '' && !l.startsWith('#'))
	.map((l) => l.split('\t'))
	.map(([remote, url, expected]) => ({ remote: remote === '-' ? null : remote!, url: url!, web: expected === 'web' }));

const openWebTab = vi.fn<(url: string) => unknown>();
const register = (remote: string | null) => setExternalLinkTarget({ remoteWebUrl: () => remote, openWebTab });

afterEach(() => {
	setExternalLinkTarget(null);
	openWebTab.mockClear();
});

describe('AC-131-4・5 Command + Option だけの例外(契約2)', () => {
	test('要件99 の表のどの行でも、Command + Option なら「Web のタブで開く URL」と同じ答え', () => {
		expect(rows.length).toBeGreaterThan(15);
		for (const { remote, url, web } of rows) {
			register(remote);
			expect(linkOpensInWebTab(url, remote), `表の答え ${url}`).toBe(web);
			expect(isGitHostLink(url), `isGitHostLink ${url} (remote ${remote})`).toBe(web);
			expect(byModifier(url, BOTH), `Command + Option ${url} (remote ${remote})`).toBe(web);
		}
		expect(openWebTab, '判定だけで、Web のタブを開かない').not.toHaveBeenCalled();
	});

	test('修飾なし・Command だけ・Option だけでは、どの URL でも false(今までの道)', () => {
		for (const { remote, url } of rows) {
			register(remote);
			for (const event of OTHERS) expect(byModifier(url, event), `${JSON.stringify(event)} ${url}`).toBe(false);
		}
	});

	test('remote は押したときの値を使う(窓の root が変わったら答えも変わる)', () => {
		let remote: string | null = null;
		setExternalLinkTarget({ remoteWebUrl: () => remote, openWebTab });
		const url = 'https://git.example.co.jp/grp/repo';
		expect(byModifier(url, BOTH)).toBe(false);
		remote = 'https://git.example.co.jp/other/x';
		expect(byModifier(url, BOTH)).toBe(true);
		expect(isGitHostLink(url)).toBe(true);
	});

	test('口の登録が無いときは remote なしとして決める(組み込みのホストだけ)', () => {
		expect(isGitHostLink('https://github.com/o/r')).toBe(true);
		expect(byModifier('https://gitlab.com/g/r', BOTH)).toBe(true);
		expect(byModifier('https://git.example.co.jp/g/r', BOTH)).toBe(false);
		expect(byModifier('https://example.com/', BOTH)).toBe(false);
	});

	test('読めない URL・手元の文書・文書の中へのリンクは false(投げない)', () => {
		register('https://github.com/o/r');
		for (const url of ['', 'not a url', './other.md', '#sec', 'file:///a/github.com/x.md', 'mailto:a@github.com']) {
			expect(isGitHostLink(url), url).toBe(false);
			expect(byModifier(url, BOTH), url).toBe(false);
		}
	});
});
