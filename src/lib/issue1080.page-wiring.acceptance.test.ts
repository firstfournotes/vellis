/**
 * Issue #1080 の受け入れテスト — ページ `+page.svelte` の、つなげず空のタブに戻したときの知らせの行(AC6。ソース走査。unit プロジェクト。
 * 作りは dashboard-tmux-remote.req98c.page-wiring.acceptance.test.ts と同じ)。
 *
 * ## 配線に求める契約(test-writer 決定 2026-12-23)
 * - 知らせの行に出る文字は、改行・タブ(`\r` `\n` `\t`)の並びを空白 1 つに置き換えてから `sanitizeUntrustedText` に通したもの
 *   (置き換えは 2026-12-23 のレビューの指摘。先に通すと前後の語がくっつく)。通す場所はどちらでもよい: 描くとき
 *   (`{<式>(tmuxNotices[tab.id])}`)か、控えに入れるとき(`tmuxNotices[…] = <式>` を**すべての**代入=tmux と claude-attach の両方で)
 * - 書き方と関数の名前は固定しない。ページの 2 つの式(控えに入れる式・描く式)を取り出して実際に動かし、出る文字で判定する。
 *   式で使ってよいのは、その関数の文字列の引数・`$lib/…` から名前で import した関数・JavaScript の組み込みだけ(ページの中に
 *   作った関数や途中の変数は、このテストでは動かせない)
 * - `onTmuxFailed` から `tmuxFailureEmptiesTab(<文>, <名前>, <ホスト>)` までは生のまま(その手前で sanitize しない)
 *
 * **実装の前に赤になる理由**: 初め=ページは生の文を控えて、そのまま描く。置き換えを足す前=改行・タブが消えて前後の語がくっつく。
 * 生のまま照合する方は実装の前から緑(守り)。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const page = readFileSync(resolve(__dirname, '../routes/+page.svelte'), 'utf-8')
	.replace(/\/\*[\s\S]*?\*\//g, '')
	.replace(/<!--[\s\S]*?-->/g, '')
	.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');

/** ページが `import { … } from '$lib/…'` で取り込んだ名前 → 元の名前とモジュール。 */
const imported = new Map<string, { name: string; module: string }>();
for (const [, names, module] of page.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\$lib\/([^']+)'/g)) {
	for (const part of names.split(',')) {
		const [name, alias = name] = part.trim().split(/\s+as\s+/);
		if (/^\w+$/.test(name)) imported.set(alias, { name, module });
	}
}

/** ページの式を、変数 `scope` とページが $lib から取り込んだ関数だけで動かす。 */
async function evaluate(expression: string, scope: Record<string, unknown>): Promise<unknown> {
	const known: Record<string, unknown> = { ...scope };
	for (const word of new Set(expression.match(/[A-Za-z_$][\w$]*/g) ?? [])) {
		const from = imported.get(word);
		if (!from || word in known) continue;
		const module: Record<string, unknown> = await import(/* @vite-ignore */ resolve(__dirname, from.module));
		known[word] = module[from.name];
	}
	return new Function(...Object.keys(known), `return (${expression});`)(...Object.values(known));
}

describe('AC6: つなげず空のタブに戻したときの知らせの行は sanitize した文字', () => {
	const drawn = [...page.matchAll(/<span class="local-version-notice-text">\{([^}]*\btmuxNotices\b[^}]*)\}<\/span>/g)].map((m) => m[1].trim());
	const kept = [...page.matchAll(/\btmuxNotices\[[^\]]+\]\s*=(?!=)\s*([^;\n]+)/g)].map((m) => {
		const owner = [...page.slice(0, m.index).matchAll(/function\s+(\w+)\(([^)]*)\)/g)].at(-1);
		return { value: m[1].trim(), owner: owner?.[1] ?? '', message: owner?.[2].match(/(\w+)\s*:\s*string\b/)?.[1] ?? '' };
	});

	/** 失敗の文 `message` が、控えに入れる式と描く式を通って画面に出る文字(代入ごと)。 */
	async function shown(message: string) {
		const lines: Array<[string, unknown]> = [];
		for (const { value, owner, message: parameter } of kept) {
			const notice = await evaluate(value, { [parameter]: message });
			lines.push([owner, await evaluate(drawn[0], { tab: { id: 't1' }, tmuxNotices: { t1: notice } })]);
		}
		return lines;
	}

	test('知らせの行は 1 つ・控えに入れるのは tmux と claude-attach の 2 つ', () => {
		expect(drawn, 'the notice line').toHaveLength(1);
		expect(kept.map((k) => k.owner)).toEqual(expect.arrayContaining(['tmuxAttachFailed', 'claudeAttachFailed']));
	});

	test('向きを変える文字・見えない文字・エスケープ列は出ない。ZWJ の絵文字と普通の文はそのまま', async () => {
		for (const [message, line] of [
			['tmux session ev\u202Eil\u200B-work no longer\u001b exists.', 'tmux session evil-work no longer exists.'],
			['tmux session \u{1F468}\u200D\u{1F469} home no longer exists.', 'tmux session \u{1F468}\u200D\u{1F469} home no longer exists.'],
		]) {
			for (const [owner, text] of await shown(message)) expect(text, owner).toBe(line);
		}
	});

	test('複数行の文: 改行・タブの並びは空白 1 つ(前後の語がくっつかない)', async () => {
		for (const [owner, text] of await shown('line\u200B one\r\n\tline two\nline\tthree')) {
			expect(text, owner).toBe('line one line two line three');
		}
	});

	test('空に戻すかの照合(tmuxFailureEmptiesTab)には生の文・生の名前・生のホストが渡る', () => {
		const passed = /onTmuxFailed=\{\((\w+)\)\s*=>\s*tmuxAttachFailed\(tab\.id,\s*\1\)\}/.test(page);
		expect(passed, 'onTmuxFailed={(message) => tmuxAttachFailed(tab.id, message)}').toBe(true);
		const start = page.indexOf('function tmuxAttachFailed(');
		expect(start).toBeGreaterThanOrEqual(0);
		const check = page.indexOf('tmuxFailureEmptiesTab(', start);
		expect(check).toBeGreaterThan(start);
		const upToCheck = page.slice(start, page.indexOf(')', check) + 1);
		expect(upToCheck).toMatch(/tmuxFailureEmptiesTab\(message,\s*content\.session,\s*content\.host\)$/);
		expect(upToCheck).not.toContain('sanitizeUntrustedText');
	});
});
