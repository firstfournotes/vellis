/**
 * 要件131 契約3: Web のタブの今のページがログインの画面か(パスキーが使えないことを知らせる 1 行を出すか)。
 * 見るのは URL だけで、ページの中身は読まない(要件93 契約11)。
 */

import { parseUrl } from '$lib/external-link';

/** GitLab とみなすホスト(src-tauri/src/web_tab/repo.rs の `host_kind` と同じ= gitlab.com と、先頭のラベルが gitlab のホスト)。 */
function isGitLabHost(host: string): boolean {
	return /^gitlab\../.test(host);
}

/** `github.com` の `/login` とその下・GitLab の `/users/sign_in`(https だけ)。読めない URL は false。 */
export function isLoginPage(url: string): boolean {
	const u = parseUrl(url);
	if (u?.protocol !== 'https:') return false;
	const host = u.hostname.replace(/\.+$/, '');
	if (host === 'github.com') return /^\/login(\/|$)/.test(u.pathname);
	return isGitLabHost(host) && /^\/users\/sign_in\/?$/.test(u.pathname);
}
