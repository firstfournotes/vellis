/**
 * 要件108 ステージ1(ssh の root の窓の tmux のパネル)の受け入れテスト — 定数とページの配線(ソース走査。unit プロジェクト)
 * (docs/requirements/req-108.md 契約4・7・9 / AC-108-2・4・6 の親の側)
 *
 * 部品の描画は components/TmuxPanel.req108.wiring.test.ts。ここは `$lib/tmux-panel` の定数と、`+page.svelte` が TmuxPanel の
 * `onOpen` の 3 つ目の引数(host)で要件98 ステージ2 のリモートの tmux のタブ(`openRemoteTmuxTab`)を開くことを文字面で固定する
 * (要件95 の tmux-tabs.page-wiring.req95.acceptance.test.ts と同じ流儀。+page.svelte を JSDOM にマウントする土台が無い)。
 *
 * **実装の前に赤になる理由**: `TMUX_REMOTE_REFRESH_INTERVAL_MS` が `$lib/tmux-panel` に無い。TmuxPanel がそれを使わない。
 * `+page.svelte` の TmuxPanel の `onOpen` は `openTmuxTab`(2 引数)だけで、host で `openRemoteTmuxTab` に分かれない。
 *
 * ## 配線に求める契約(test-writer 決定 2026-12-12・オーケストレーターの作りの方針 10・12)
 * - `$lib/tmux-panel`: `export const TMUX_REMOTE_REFRESH_INTERVAL_MS = 5000`(手元の `TMUX_REFRESH_INTERVAL_MS = 2000` は変えない)
 * - `TmuxPanel.svelte`: `TMUX_REMOTE_REFRESH_INTERVAL_MS` を `$lib/tmux-panel` から読む(5000 を書かない)。
 *   リモートの tmux が無いときの 1 行は `$lib/dashboard-tmux` の `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`(文を書かない)
 * - `+page.svelte`: `<TmuxPanel onOpen={…}>` の式(またはそれが名指す関数)が、host があれば `openRemoteTmuxTab(` に、無ければ
 *   `openTmuxTab(` に渡す。`openRemoteTmuxTab` は要件98 のまま `workspace.newRemoteTmuxTab(`(タブの中身に host を持つ=起動し直し・
 *   reload で同じホストに付け直す=契約9)
 *
 * ## 判断の記録(test-writer 2026-12-12)
 * - onOpen の式は、矢印関数でも名前付きの関数でもよい(要件95 のテストは式に `openTmuxTab` の字面を求めるので、名前付きにするなら
 *   `openTmuxTab` を含む名前にするか式の中で呼ぶ)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { TMUX_REFRESH_INTERVAL_MS, TMUX_REMOTE_REFRESH_INTERVAL_MS } from './tmux-panel';

const SRC = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

function balanced(src: string, from: number, open = '(', close = ')'): string {
	const at = src.indexOf(open, from);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === open) depth++;
		else if (c === close) {
			depth--;
			if (depth === 0) return src.slice(at, i + 1);
		}
	}
	throw new Error(`unbalanced ${open} at ${from}`);
}

function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
}

/** `<Tag …>` の開きタグ(属性まで)。 */
function openingTag(src: string, tag: string): string {
	const at = src.indexOf(`<${tag}`);
	expect(at, `+page.svelte must render <${tag}`).toBeGreaterThanOrEqual(0);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') depth--;
		else if (c === '>' && depth === 0) return src.slice(at, i + 1);
	}
	throw new Error(`unterminated <${tag}`);
}

/** `name={…}` の式(対応する閉じ括弧まで)。 */
function attrExpr(tag: string, name: string): string {
	const at = tag.indexOf(`${name}={`);
	expect(at, `${name}={…} on ${tag.slice(0, 40)}`).toBeGreaterThanOrEqual(0);
	return balanced(tag, at + name.length + 1, '{', '}');
}

/** 式の文字面と、その式が名指す・呼ぶ関数(1 段)の本体。 */
function handlerText(src: string, expr: string): string {
	let text = expr;
	for (const m of expr.matchAll(/\b([a-zA-Z_]\w*)\b/g)) {
		const body = functionBody(src, m[1]);
		if (body) text += `\n${body}`;
	}
	return text;
}

describe('AC-108-4: 取り直しの間隔', () => {
	test('TMUX_REMOTE_REFRESH_INTERVAL_MS は 5000・手元の TMUX_REFRESH_INTERVAL_MS は 2000 のまま', () => {
		expect(TMUX_REMOTE_REFRESH_INTERVAL_MS).toBe(5000);
		expect(TMUX_REFRESH_INTERVAL_MS).toBe(2000);
	});

	// 要件111 で改めた(B・期待は同じ。2026-12-18): TmuxPanel.svelte は SessionsPanel.svelte に替わった(契約1)。前= components/TmuxPanel.svelte。
	// 要件111 ステージ2 で改めた(2026-12-20・区分 A ※。根拠= req-111.md 契約19・AC-111-15〔ssh の root の窓で AC-111-9 と同じ〕):
	// 前= リモートに tmux が無い 1 行は $lib/dashboard-tmux の REMOTE_TMUX_NOT_INSTALLED_MESSAGE を import して出す・後= 手元と同じ
	// $lib/tmux-panel の TMUX_NOT_INSTALLED_MESSAGE と TMUX_INSTALL_HINT(パネルの振る舞いは SessionsPanel.tmux-req108.wiring.test.ts)。
	// 文を書かない・5000 を書かないのは同じ。
	test('SessionsPanel は TMUX_REMOTE_REFRESH_INTERVAL_MS を $lib/tmux-panel から読み、tmux が無い 2 行(手元・リモートとも)は $lib/tmux-panel の定数', () => {
		const panel = withoutComments(read('components/SessionsPanel.svelte'));
		expect(panel.length, 'SessionsPanel.svelte exists').toBeGreaterThan(0);
		expect(panel).toMatch(/import\s*\{[^}]*\bTMUX_REMOTE_REFRESH_INTERVAL_MS\b[^}]*\}\s*from\s*'\$lib\/tmux-panel'/);
		expect(panel).toMatch(/import\s*\{[^}]*\bTMUX_NOT_INSTALLED_MESSAGE\b[^}]*\}\s*from\s*'\$lib\/tmux-panel'/);
		expect(panel).toMatch(/import\s*\{[^}]*\bTMUX_INSTALL_HINT\b[^}]*\}\s*from\s*'\$lib\/tmux-panel'/);
		expect(panel, 'the panel no longer shows the remote’s own line').not.toMatch(/\bREMOTE_TMUX_NOT_INSTALLED_MESSAGE\b/);
		expect(panel).not.toMatch(/\b5000\b/);
		expect(panel).not.toMatch(/['"`]tmux is not installed on this machine\.['"`]/);
	});
});

// 要件111 で改めた(B・期待は同じ。2026-12-18): tmux のパネルは Sessions のパネル(SessionsPanel)になり、開く口の名前は onOpenTmux
// (旧 Agents のパネルと同じ名前)。前= <TmuxPanel onOpen={…}>・後= <SessionsPanel onOpenTmux={…}>。host で分かれる期待は同じ。
describe('AC-108-2・AC-108-6: +page.svelte は SessionsPanel の onOpenTmux の host でリモートの tmux のタブを開く', () => {
	test('onOpenTmux は host があれば openRemoteTmuxTab、無ければ openTmuxTab', () => {
		const p = withoutComments(read('routes/+page.svelte'));
		const tag = openingTag(p, 'SessionsPanel');
		const expr = attrExpr(tag, 'onOpenTmux');
		const text = handlerText(p, expr);
		expect(text, `onOpen={…}: ${expr}`).toMatch(/\bopenRemoteTmuxTab\s*\(/);
		expect(text, `onOpen={…}: ${expr}`).toMatch(/\bopenTmuxTab\s*\(/);
		const remoteCall = text.slice(text.search(/\bopenRemoteTmuxTab\s*\(/));
		const args = balanced(remoteCall, 0);
		expect(args.split(',').length, `openRemoteTmuxTab(host, session, detachOthers): ${args}`).toBe(3);
	});

	test('openRemoteTmuxTab は要件98 のまま、host を持つリモートの tmux のタブを作る(起動し直しで同じホストに付け直す)', () => {
		const p = withoutComments(read('routes/+page.svelte'));
		const body = functionBody(p, 'openRemoteTmuxTab');
		expect(body, '+page.svelte defines openRemoteTmuxTab').not.toBeNull();
		expect(body!).toMatch(/workspace\.newRemoteTmuxTab\(\s*session\s*,\s*host\s*\)/);
		expect(body!).toMatch(/invoke<boolean>\(\s*'tmux_reveal'\s*,\s*\{\s*session\s*,\s*host\s*\}\s*\)/);
	});
});
