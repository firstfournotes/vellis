/**
 * タブの見出しの区別(要件92 契約9 の 2・AC-92-7)。
 *
 * 同じ窓の中に同じファイル名のタブが 2 つ以上あるときは、区別できるだけ親フォルダの名前を薄い字で添える
 * (`index.md — docs`)。同じ見出しの組には同じ段数を使い(`docs` と `x/docs` を混ぜない)、段を増やしても区別できない
 * もの(同じ URI)どうしは、区別できる段数で止める。空のタブ(New Tab)は何個あっても添えない。
 */
import { contentTitle, contentTooltip, isLocalTerminalContent, uriPath } from './tab-content';
import { decodePercentLenient } from '$lib/uri';
import type { Tab, TabId } from './tabs';
import { sshTabTitle, sshTabTooltip, type SshHost } from './ssh-title';

export interface TabLabel {
	/** 見出し(contentTitle と同じ=文書はファイル名・空は New Tab)。 */
	title: string;
	/** 区別のための親フォルダ(薄い字)。要らなければ null。複数段なら `/` でつなぐ(`x/docs`)。 */
	hint: string | null;
	/** ポインタを載せたときの説明(contentTooltip と同じ)。 */
	tooltip: string | null;
}

/** URI の親フォルダの名前の列(パーセント復号・root 側から)。`file:///a/b/c.md` → ['a', 'b']。ssh の authority は含めない。 */
export function parentSegments(uri: string): string[] {
	const segments = uriPath(uri)
		.split('/')
		.filter((s) => s.length > 0)
		.map(decodePercentLenient);
	return segments.slice(0, -1);
}

/** 親の列の末尾 n 段(足りなければ持っている分)を `/` でつないだもの。0 段なら ''。 */
function tail(parents: string[], n: number): string {
	return parents.slice(Math.max(0, parents.length - n)).join('/');
}

/** 同じ見出しの文書の組に付ける hint(組の中で互いに区別できる最小の段数。全部同じ URI なら null)。 */
function hintsFor(group: Array<{ id: TabId; uri: string }>): Map<TabId, string | null> {
	const out = new Map<TabId, string | null>();
	const distinctUris = new Set(group.map((g) => g.uri));
	if (distinctUris.size < 2) {
		for (const g of group) out.set(g.id, null);
		return out;
	}
	const parents = new Map(group.map((g) => [g.id, parentSegments(g.uri)]));
	const maxDepth = Math.max(...[...parents.values()].map((p) => p.length));
	// 違う URI どうしの hint が全部違う最小の段数(足りなければ持っている段の最大で止める)。
	let depth = maxDepth;
	for (let n = 1; n <= maxDepth; n++) {
		const byUri = new Map<string, string>();
		for (const g of group) byUri.set(g.uri, tail(parents.get(g.id) ?? [], n));
		if (new Set(byUri.values()).size === byUri.size) {
			depth = n;
			break;
		}
	}
	for (const g of group) {
		const hint = tail(parents.get(g.id) ?? [], depth);
		out.set(g.id, hint === '' ? null : hint);
	}
	return out;
}

/**
 * 窓の中のタブ全部(グループをまたいでよい)から、タブごとの見出しを決める。
 * `sshHosts`(タブの id → ホスト。要件107)にあるターミナルのタブは `ssh: <ホスト>`・説明は `ssh: <利用者>@<ホスト>`。
 * この Mac のセッションのタブ(kind tmux・host なし)は `<名前> · ssh: <ホスト>`(要件111 契約11)。ほかのタブは入っていても今のまま
 * (要件107 契約2 の 3)。
 */
export function tabLabels(
	tabs: readonly Tab[],
	sshHosts?: Readonly<Record<TabId, SshHost>>
): Record<TabId, TabLabel> {
	const labels: Record<TabId, TabLabel> = {};
	const byTitle = new Map<string, Array<{ id: TabId; uri: string }>>();
	for (const tab of tabs) {
		const ssh = isLocalTerminalContent(tab.content) ? sshHosts?.[tab.id] : undefined;
		if (ssh) {
			// 要件111 契約11 (m): この Mac のセッションのタブは名前を残して `<名前> · ssh: <ホスト>`(リモートの tmux のタブは #1025 のまま)。
			const title = tab.content.kind === 'tmux' ? `${contentTitle(tab.content)} · ${sshTabTitle(ssh)}` : sshTabTitle(ssh);
			labels[tab.id] = { title, hint: null, tooltip: sshTabTooltip(ssh) };
			continue;
		}
		const title = contentTitle(tab.content);
		// Issue #1025(#1001 の試用): tmux のタブはリモートでも hint を添えない(この Mac のタブと同じ)。
		// ホストはポインタを載せたときの説明(`tmux: <名前> on <ホスト>`)にだけ出す。
		labels[tab.id] = { title, hint: null, tooltip: contentTooltip(tab.content) };
		if (tab.content.kind !== 'document') continue;
		const group = byTitle.get(title) ?? [];
		group.push({ id: tab.id, uri: tab.content.uri });
		byTitle.set(title, group);
	}
	for (const group of byTitle.values()) {
		if (group.length < 2) continue;
		for (const [id, hint] of hintsFor(group)) labels[id] = { ...labels[id], hint };
	}
	return labels;
}

/** `index.md — docs` の 1 行(hint が null なら title だけ)。TabStrip の表示と title 属性の素。 */
export function formatTabLabel(label: TabLabel): string {
	return label.hint === null ? label.title : `${label.title} — ${label.hint}`;
}
