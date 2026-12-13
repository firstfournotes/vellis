/**
 * 要件99(GitHub・GitLab・root の remote のホストの URL は、リンクを押したら Vellis の Web のタブで開く)の受け入れテスト —
 * 画面の振り分けの規則と、その入口(docs/requirements/req-99.md 契約1・3・2026-12-10。unit プロジェクト)
 *
 * 見る AC: **AC-99-1**(振り分けの規則・開く URL は元のまま・要件93 の `host_allowed` と同じ答え)、**AC-99-5** の一部
 * (開くのは登録された口=`openNewWebTab`。root を選ぶ画面の間は開かない=口が何も開かなくても既定のブラウザへ回さない)。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-10)
 *
 * ```text
 * src/lib/external-link.ts(新規・純粋な部分と、窓に 1 つの登録)
 *   /// 要件93 policy.rs の BUILTIN_HOSTS と同じ並び(このテストが policy.rs を読んで比べる)
 *   export const WEB_TAB_LINK_HOSTS: readonly string[]
 *   /// 契約1: https で、ホストが WEB_TAB_LINK_HOSTS のどれか(とその下)か remoteWebUrl のホスト(同じホストだけ)なら true。
 *   /// 大文字と小文字は区別しない・末尾の `.` は落とす(policy.rs の host_matches と同じ)。読めない URL・null の remote は false / 無し
 *   export function linkOpensInWebTab(url: string, remoteWebUrl: string | null): boolean
 *   export interface ExternalLinkTarget { remoteWebUrl: () => string | null; openWebTab: (url: string) => unknown }
 *   /// 窓の +page.svelte が 1 回登録する(null で外す)
 *   export function setExternalLinkTarget(target: ExternalLinkTarget | null): void
 *   /// 登録があり、linkOpensInWebTab(url, target.remoteWebUrl()) なら target.openWebTab(url)(URL は元のまま)を呼んで true。
 *   /// それ以外は何も呼ばずに false(呼ぶ側が今までどおり openUrl(url) で既定のブラウザへ)
 *   export function openLinkInWebTab(url: string): boolean
 * ```
 *
 * 呼ぶ側の形は `if (!openLinkInWebTab(href)) openUrl(href)`(Viewer・MarkdownEditor・TerminalView・+page の HTML のリンク)。
 * `openUrl` を呼ぶ側に残すのは、既存のテスト(navigation-net.acceptance.test.ts の `openUrl(href)`・html-link.page-wiring の
 * `openUrl` の import)を書き換えないため(判断の記録 2)。
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * 1. 表は `src-tauri/tests/fixtures/req99_link_route.tsv` の 1 つ。Rust の acceptance_req99.rs が同じ表を要件93 の `host_allowed` /
 *    `classify` で確かめ、ここが同じ表を `linkOpensInWebTab` で確かめる。画面から呼ぶ Rust の command にしなかったのは、command を
 *    1 つ足すと、command の一覧の数を固定した既存の Rust のテスト 9 本(acceptance_req93b・76・76d・74・89・92b・95・95c・96)の
 *    書き換えが要り、承認が要るため(req-99.md 判断の記録「同じ表のテストで両方を固定する」の側を選んだ)
 * 2. `openLinkInWebTab` は「開いたか」でなく「規則で Web のタブと決まったか」を返す。root を選ぶ画面の間は `openWebTab`
 *    (= openNewWebTab)が何も開かないが、そのときに既定のブラウザへ回すと契約3 の 3「開かない」に反するため
 * 3. http・mailto などは `openWebTab` を呼ばない(契約1 の 5)。`openUrl` を呼ぶのは呼ぶ側
 *
 * ## 実装前の見立て(赤の理由)
 * `src/lib/external-link.ts` が無いので、このファイルは import で落ちる(全件が赤)。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { WEB_TAB_LINK_HOSTS, linkOpensInWebTab, openLinkInWebTab, setExternalLinkTarget } from '$lib/external-link';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

interface Row {
	line: number;
	remote: string | null;
	url: string;
	web: boolean;
	note: string;
}

/** src-tauri/tests/fixtures/req99_link_route.tsv(Rust の acceptance_req99.rs と同じ表)。 */
function table(): Row[] {
	const rows: Row[] = [];
	read('src-tauri/tests/fixtures/req99_link_route.tsv')
		.split('\n')
		.forEach((raw, i) => {
			if (raw.trim() === '' || raw.startsWith('#')) return;
			const cols = raw.split('\t');
			if (cols.length < 3) throw new Error(`line ${i + 1}: remote<TAB>url<TAB>expect[<TAB>note]: ${JSON.stringify(raw)}`);
			if (cols[2] !== 'web' && cols[2] !== 'browser') throw new Error(`line ${i + 1}: expect is web or browser: ${cols[2]}`);
			rows.push({ line: i + 1, remote: cols[0] === '-' ? null : cols[0]!, url: cols[1]!, web: cols[2] === 'web', note: cols[3] ?? '' });
		});
	return rows;
}

/** policy.rs の `pub const BUILTIN_HOSTS: [&str; N] = [ … ];` の中身。 */
function rustBuiltinHosts(): string[] {
	const src = read('src-tauri/src/web_tab/policy.rs');
	const m = /pub\s+const\s+BUILTIN_HOSTS\s*:\s*\[\s*&str\s*;\s*\d+\s*\]\s*=\s*\[([^\]]*)\]/.exec(src);
	if (!m) throw new Error('policy.rs: BUILTIN_HOSTS not found');
	return Array.from(m[1]!.matchAll(/"([^"]+)"/g), (x) => x[1]!);
}

const REMOTE = 'https://github.com/firstfournotes/product-vellis';

afterEach(() => {
	setExternalLinkTarget(null);
});

// ---------------------------------------------------------------------------
// AC-99-1 振り分けの規則(契約1)
// ---------------------------------------------------------------------------

describe('AC-99-1 linkOpensInWebTab: 表(Rust と同じ)の全部の行で、Web のタブ / 既定のブラウザ', () => {
	const rows = table();

	test('表は AC-99-1 の 14 行を含む(Rust の側も同じことを確かめる)', () => {
		expect(rows.filter((r) => r.note.startsWith('AC:'))).toHaveLength(14);
	});

	test.each(rows.map((r) => [r.line, r.url, r.remote, r.web] as const))('line %i: %s (remote %s) → web=%s', (_line, url, remote, web) => {
		expect(linkOpensInWebTab(url, remote)).toBe(web);
	});
});

describe('AC-99-1 規則は要件93 の host_allowed と同じ(同じ規則を 2 か所に書くときの固定)', () => {
	test('WEB_TAB_LINK_HOSTS は policy.rs の BUILTIN_HOSTS と同じ並び', () => {
		const rust = rustBuiltinHosts();
		expect(rust, '前提: policy.rs から読めた').toEqual(['github.com', 'gitlab.com']);
		expect([...WEB_TAB_LINK_HOSTS]).toEqual(rust);
	});

	test('組み込みのホストはどれも、そのものとその下が Web のタブ・前後に字を足したものは既定のブラウザ(remote なし)', () => {
		for (const host of rustBuiltinHosts()) {
			expect(linkOpensInWebTab(`https://${host}/x`, null), host).toBe(true);
			expect(linkOpensInWebTab(`https://sub.${host}/x`, null), `sub.${host}`).toBe(true);
			expect(linkOpensInWebTab(`https://${host.toUpperCase()}/x`, null), host.toUpperCase()).toBe(true);
			expect(linkOpensInWebTab(`https://evil${host}/x`, null), `evil${host}`).toBe(false);
			expect(linkOpensInWebTab(`https://${host}.evil.example/x`, null), `${host}.evil.example`).toBe(false);
			expect(linkOpensInWebTab(`http://${host}/x`, null), `http ${host}`).toBe(false);
		}
	});

	test('利用者が URL の欄に入れたホストは使わない: remote でないホストは、どの引数でも既定のブラウザ(契約1 の 2)', () => {
		expect(linkOpensInWebTab('https://example.com/a', REMOTE)).toBe(false);
		expect(linkOpensInWebTab('https://example.com/a', null)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-99-1・AC-99-5 入口: openLinkInWebTab と登録(契約1 の 4・契約3)
// ---------------------------------------------------------------------------

function target(remote: string | null = REMOTE, opened: unknown = 't9') {
	const openWebTab = vi.fn((_url: string) => opened);
	const remoteWebUrl = vi.fn(() => remote);
	return { openWebTab, remoteWebUrl };
}

describe('AC-99-1 openLinkInWebTab: 登録された口へ、元のままの URL を渡す', () => {
	test('登録が無いときは何も呼ばず false(呼ぶ側が今までどおり既定のブラウザへ)', () => {
		expect(openLinkInWebTab('https://github.com/firstfournotes/product-vellis/issues/978')).toBe(false);
	});

	test('GitHub の URL: openWebTab を 1 回、クエリと # を含めて元のままの URL で呼び、true', () => {
		const t = target();
		setExternalLinkTarget(t);
		const url = 'https://github.com/firstfournotes/product-vellis/issues/978?tab=a&q=is%3Aopen#issuecomment-1';
		expect(openLinkInWebTab(url)).toBe(true);
		expect(t.openWebTab).toHaveBeenCalledTimes(1);
		expect(t.openWebTab).toHaveBeenCalledWith(url);
	});

	test('大文字のホストも作り直さずに元のまま渡す(契約1 の 4)', () => {
		const t = target();
		setExternalLinkTarget(t);
		expect(openLinkInWebTab('https://GitHub.com/x?y=1#Z')).toBe(true);
		expect(t.openWebTab).toHaveBeenCalledWith('https://GitHub.com/x?y=1#Z');
	});

	test.each([
		'https://example.com/',
		'http://github.com/firstfournotes/x',
		'https://raw.githubusercontent.com/firstfournotes/x/main/a.md',
		'mailto:a@example.com',
		'tel:+81-3-0000-0000',
	])('既定のブラウザの URL(%s): openWebTab を呼ばず false', (url) => {
		const t = target();
		setExternalLinkTarget(t);
		expect(openLinkInWebTab(url)).toBe(false);
		expect(t.openWebTab).not.toHaveBeenCalled();
	});

	test('remote のホスト(iii)は、押したときの remoteWebUrl() で決まる(窓の root が変われば変わる)', () => {
		let remote: string | null = 'https://gitlab.example.co.jp/grp/repo';
		const openWebTab = vi.fn((_url: string) => 't3');
		setExternalLinkTarget({ remoteWebUrl: () => remote, openWebTab });
		expect(openLinkInWebTab('https://gitlab.example.co.jp/other/x')).toBe(true);
		expect(openWebTab).toHaveBeenCalledWith('https://gitlab.example.co.jp/other/x');
		remote = null;
		expect(openLinkInWebTab('https://gitlab.example.co.jp/other/y')).toBe(false);
		expect(openWebTab).toHaveBeenCalledTimes(1);
		// 組み込みのホストは remote が無くても Web のタブ
		expect(openLinkInWebTab('https://github.com/a/b')).toBe(true);
		expect(openWebTab).toHaveBeenCalledTimes(2);
	});

	test('setExternalLinkTarget(null) で外すと、もう呼ばない', () => {
		const t = target();
		setExternalLinkTarget(t);
		setExternalLinkTarget(null);
		expect(openLinkInWebTab('https://github.com/a/b')).toBe(false);
		expect(t.openWebTab).not.toHaveBeenCalled();
	});

	test('後から登録した口が前の口に代わる(窓に 1 つ)', () => {
		const first = target();
		const second = target();
		setExternalLinkTarget(first);
		setExternalLinkTarget(second);
		expect(openLinkInWebTab('https://github.com/a/b')).toBe(true);
		expect(first.openWebTab).not.toHaveBeenCalled();
		expect(second.openWebTab).toHaveBeenCalledTimes(1);
	});
});

describe('AC-99-5 root を選ぶ画面の間(口が何も開かない)も、既定のブラウザへ回さない(契約3 の 3)', () => {
	test('openWebTab が null を返しても(openNewWebTab が開かなかった)、Web のタブの URL なら true のまま', () => {
		const t = target(REMOTE, null);
		setExternalLinkTarget(t);
		expect(openLinkInWebTab('https://github.com/firstfournotes/product-vellis/pull/1')).toBe(true);
		expect(t.openWebTab).toHaveBeenCalledTimes(1);
	});
});
