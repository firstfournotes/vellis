/**
 * 要件111 ステージ1 の見直し(/code-review 1 回目の指摘 1)の受け入れテスト — `+page.svelte` のつなぎ(ソース走査・unit プロジェクト)。
 * 正本= docs/requirements/req-120.md 契約1 の ③・docs/requirements/req-111.md 契約9・11(m)。
 * ふつうのターミナルのタブの分は terminal-remote-drop.page-wiring.acceptance.test.ts(要件120。変えていない)。
 *
 * ## 配線に求める契約(test-writer 2026-12-23)
 * - `tab.content.kind === 'tmux'` の `<TerminalView>` にも `sshHost` を渡す。値は `sshHostsOfTabs[tab.id]`(見出し `<名前> · ssh: <ホスト>` を
 *   出しているのと同じもの。Rust の `terminal_ssh_status` が、手元の tmux のタブの選んでいるペインの前面から答える)
 * - host を持つタブ(別のマシン)は `tmux.host` が先(remoteDropHost が決める)なので、値を分けても分けなくてもよい
 *
 * ## 赤の源
 * 今の tmux の枝の `<TerminalView>` に sshHost が無い。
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

describe('要件120 契約1 の ③: セッションのタブ(kind tmux)に選んでいるペインの前面の ssh の行き先を渡す', () => {
	test("kind === 'tmux' の <TerminalView> は sshHost に sshHostsOfTabs[tab.id] を受ける(tmux の props はそのまま)", () => {
		const src = page();
		const at = src.search(/\{:else if tab\.content\.kind === 'tmux'\}/);
		expect(at, "+page.svelte に {:else if tab.content.kind === 'tmux'} の枝がある").toBeGreaterThanOrEqual(0);
		const tag = nextOpeningTag(src, at, 'TerminalView');
		expect(tag, 'その枝に <TerminalView>').not.toBeNull();
		expect(attrValue(tag!, 'tmux'), 'tmux={{ session, detachOthers, host }}').toMatch(/host:\s*tab\.content\.host/);
		const value = attrValue(tag!, 'sshHost');
		expect(value, `<TerminalView> に sshHost=…: ${tag}`).not.toBeNull();
		expect(value!.replace(/\s+/g, '')).toContain('sshHostsOfTabs[tab.id]');
	});
});
