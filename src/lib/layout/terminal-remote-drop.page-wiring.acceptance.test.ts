/**
 * 要件120 の受け入れテスト(docs/requirements/req-120.md 契約1 の ③・契約9・10)— `+page.svelte` のつなぎ(ソース走査・unit プロジェクト)。
 * 部品の側は src/components/TerminalView.remote-drop.wiring.test.ts、純関数は src/lib/terminal-remote-drop.acceptance.test.ts。
 *
 * ## 配線に求める契約(test-writer 2026-12-20 周回2)
 * - ふつうのターミナルのタブ(`tab.content.kind === 'terminal'`)の `<TerminalView>` に、そのタブの前面の ssh の行き先
 *   `sshHost={sshHostsOfTabs[tab.id] …}`(要件107 で作ったタブ id → ホスト。2 秒ごとに新しくなる)を渡す(契約1 の ③)
 * - 一覧の行の落とし込みは今のまま `terminalViews[…].insertDroppedPaths(treeDropPaths([...]))`(送るかどうかは TerminalView が決める=契約9・10。
 *   drop.page-wiring.acceptance.test.ts の確かめはそのまま)
 * - ページから送りの command を呼ばない(送りは TerminalView の中。ページは中身もパスも Rust に渡さない)
 *
 * ## 赤の源
 * 実装の前は `<TerminalView>` に sshHost が無い。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE_PATH = resolve(__dirname, '../../routes/+page.svelte');

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

const page = () => withoutComments(readFileSync(PAGE_PATH, 'utf-8'));

/** `from` の後の最初の `<Name …>` の開始タグ(属性の `{…}` の中の `>` では切らない)。 */
function nextOpeningTag(src: string, from: number, name: string): string | null {
	const re = new RegExp(`<${name}(?=[\\s/>])`, 'g');
	re.lastIndex = from;
	const m = re.exec(src);
	if (!m) return null;
	let depth = 0;
	for (let i = m.index; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') depth = Math.max(0, depth - 1);
		else if (c === '>' && depth === 0) return src.slice(m.index, i + 1);
	}
	return null;
}

function attrValue(tag: string, name: string): string | null {
	if (new RegExp(`(?:^|\\s)\\{\\s*${name}\\s*\\}`).test(tag)) return name;
	const m = tag.match(new RegExp(`(?:^|\\s)${name}=\\{`));
	if (!m || m.index === undefined) return null;
	const start = m.index + m[0].length;
	let depth = 1;
	for (let i = start; i < tag.length; i++) {
		if (tag[i] === '{') depth++;
		else if (tag[i] === '}') {
			depth--;
			if (depth === 0) return tag.slice(start, i);
		}
	}
	return null;
}

describe('要件120 契約1 の ③: ふつうのターミナルのタブに前面の ssh の行き先を渡す', () => {
	test("kind === 'terminal' の <TerminalView> は sshHost={sshHostsOfTabs[tab.id] …} を受ける", () => {
		const src = page();
		const at = src.search(/\{:else if tab\.content\.kind === 'terminal'\}/);
		expect(at, "+page.svelte に {:else if tab.content.kind === 'terminal'} の枝がある").toBeGreaterThanOrEqual(0);
		const tag = nextOpeningTag(src, at, 'TerminalView');
		expect(tag, 'その枝に <TerminalView>').not.toBeNull();
		const value = attrValue(tag!, 'sshHost');
		expect(value, `<TerminalView> に sshHost=…: ${tag}`).not.toBeNull();
		expect(value!.replace(/\s+/g, '')).toMatch(/^sshHostsOfTabs\[tab\.id\](\?\?null)?$/);
	});
});

describe('要件120 契約9・10: 一覧の行の落とし込みはページでは今のまま', () => {
	test('insertDroppedPaths(treeDropPaths(…)) のまま・ページは送りの command を呼ばない', () => {
		const src = page();
		expect(src).toMatch(/\.insertDroppedPaths\(\s*treeDropPaths\(/);
		expect(src).not.toMatch(/terminal_send_drop|terminal_send_local_drop|DROP_SEND_COMMAND|DROP_SEND_LOCAL_COMMAND/);
	});
});
