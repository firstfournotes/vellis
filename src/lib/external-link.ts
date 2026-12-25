/**
 * 要件99: GitHub・GitLab・窓の root の remote のホストの URL は、リンクを押したら Vellis の Web のタブで開く。
 *
 * - `linkOpensInWebTab` は振り分けの規則(req-99.md 契約1)。要件93 の Rust の `host_matches` / `host_allowed`
 *   (src-tauri/src/web_tab/policy.rs)と同じ答えを返す。両方が同じ表(src-tauri/tests/fixtures/req99_link_route.tsv)で
 *   確かめられている
 * - 窓(+page.svelte)が `setExternalLinkTarget` で口を 1 つ登録し、部品(Viewer・MarkdownEditor・TerminalView・HTML の
 *   表示)は `if (!openLinkInWebTab(url)) openUrl(url)` の形で呼ぶ
 * - 要件131 契約2: Command + Option + クリックだけは Web のタブにせず、既定のブラウザで開く(`opensInBrowserByModifier`。
 *   Viewer・MarkdownEditor・TerminalView)
 */

/** 要件93 policy.rs の `BUILTIN_HOSTS` と同じ並び(テストが policy.rs と比べる)。 */
export const WEB_TAB_LINK_HOSTS: readonly string[] = ['github.com', 'gitlab.com'];

/** policy.rs の `host_matches`: `host` が `base` そのものか、その下。 */
function hostMatches(host: string, base: string): boolean {
	const h = host.replace(/\.+$/, '').toLowerCase();
	const b = base.replace(/\.+$/, '').toLowerCase();
	return h === b || h.endsWith(`.${b}`);
}

/** policy.rs の `host_allowed`(extra は窓の root の remote のホスト 1 つ。そのホストと同じものだけ)。 */
function hostAllowed(host: string, extra: string | null): boolean {
	return (
		WEB_TAB_LINK_HOSTS.some((base) => hostMatches(host, base)) ||
		(extra !== null && host.toLowerCase() === extra.replace(/\.+$/, '').toLowerCase())
	);
}

/** 読めない URL は null(投げない)。 */
export function parseUrl(url: string): URL | null {
	try {
		return new URL(url);
	} catch {
		return null;
	}
}

/** 窓の root の remote の Web の URL から、そのホスト(読めない・null なら null)。 */
function remoteHost(remoteWebUrl: string | null): string | null {
	return remoteWebUrl === null ? null : parseUrl(remoteWebUrl)?.hostname || null;
}

/**
 * 契約1: `url` を Web のタブで開くか。https で、ホストが組み込みのホスト(とその下)か、`remoteWebUrl` のホスト
 * (同じホストだけ)なら true。読めない URL は false。
 */
export function linkOpensInWebTab(url: string, remoteWebUrl: string | null): boolean {
	const u = parseUrl(url);
	// https の URL は空でないホストを持つ(空なら new URL が投げる)ので、Rust の host_str() が None の枝は要らない。
	if (u?.protocol !== 'https:') return false;
	return hostAllowed(u.hostname, remoteHost(remoteWebUrl));
}

/** 窓が登録する口。 */
export interface ExternalLinkTarget {
	/** 押したときの窓の root の remote の Web の URL(`webRepository.webUrl`。無ければ null)。 */
	remoteWebUrl: () => string | null;
	/** Web のタブを開く(`openNewWebTab`。root を選ぶ画面の間は何も開かない)。 */
	openWebTab: (url: string) => unknown;
}

let target: ExternalLinkTarget | null = null;

/** 窓の +page.svelte が 1 回登録する(null で外す)。後から登録した口が前の口に代わる。 */
export function setExternalLinkTarget(next: ExternalLinkTarget | null): void {
	target = next;
}

/** 要件131: Git のホストの URL か(要件99 契約1 で Web のタブと決まる URL)。登録が無ければ remote なしとして決める。 */
export function isGitHostLink(url: string): boolean {
	return linkOpensInWebTab(url, target?.remoteWebUrl() ?? null);
}

/** 要件131 契約2 の 1: Git のホストの URL の Command + Option + クリックか。true なら呼ぶ側は `openUrl(url)` だけを呼ぶ。 */
export function opensInBrowserByModifier(url: string, event: { metaKey: boolean; altKey: boolean }): boolean {
	return event.metaKey && event.altKey && isGitHostLink(url);
}

/**
 * 規則で Web のタブと決まった URL なら、登録された口に元のままの URL を渡して true(口が何も開かなくても true=
 * root を選ぶ画面の間に既定のブラウザへ回さない。契約3 の 3)。登録が無い・規則の外なら何も呼ばずに false
 * (呼ぶ側が今までどおり `openUrl(url)`)。
 */
export function openLinkInWebTab(url: string): boolean {
	const t = target;
	if (!t || !linkOpensInWebTab(url, t.remoteWebUrl())) return false;
	t.openWebTab(url);
	return true;
}
