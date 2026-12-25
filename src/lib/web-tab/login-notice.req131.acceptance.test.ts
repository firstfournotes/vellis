/**
 * 要件131 の受け入れテスト — ログインの画面の判定(docs/requirements/req-131.md 契約3 の 1・4・2026-12-23。unit)
 *
 * 見る AC: **AC-131-7** の URL の部分。知らせの行(出る・閉じる・離れたら消える)は
 * `src/components/WebTabView.req131-login.wiring.test.ts`。
 *
 * ## 実装が満たす口(オーケストレーターの取り決め 6)
 *
 * ```ts
 * // --- src/lib/web-tab/login-notice.ts(新規・純関数。見るのは URL だけ)
 * export function isLoginPage(url: string): boolean;
 * //   https だけ。
 * //   github.com の /login とその下(/login・/login/…。クエリと # は見ない)
 * //   GitLab(gitlab.com と、先頭のラベルが gitlab で後ろが続くホスト= src-tauri/src/web_tab/repo.rs の host_kind と同じ)の /users/sign_in
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-23)
 * - github.com は「そのホストだけ」(gist.github.com などのサブドメインは入れない。契約3 の 1 は `github.com` と書いている)
 * - GitLab の `/users/sign_in` は「その下」を契約が書いていないので、`/users/sign_in` とその末尾の `/` だけを見て、下の道は決めない
 *   (判定しない)。`/users/sign_in_other` のような別の道は false
 *
 * ## 実装前の見立て(赤の理由)
 * `./login-notice` が無い(`src/lib/web-tab/login-notice.ts … not implemented yet`)。
 */
import { beforeAll, describe, expect, test } from 'vitest';

let isLoginPage: (url: string) => boolean = () => {
	throw new Error('src/lib/web-tab/login-notice.ts: isLoginPage(url) is not implemented yet (要件131)');
};

beforeAll(async () => {
	const found = import.meta.glob<Record<string, unknown>>('./login-notice.ts');
	const load = found['./login-notice.ts'];
	const fn = load ? (await load()).isLoginPage : undefined;
	if (typeof fn === 'function') isLoginPage = fn as (url: string) => boolean;
});

const yes = (urls: string[]) => {
	for (const url of urls) expect(isLoginPage(url), url).toBe(true);
};
const no = (urls: string[]) => {
	for (const url of urls) expect(isLoginPage(url), url).toBe(false);
};

describe('AC-131-7 github.com の /login とその下', () => {
	test('出る', () => {
		yes([
			'https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Ffirstfournotes%2Fproduct-vellis',
			'https://github.com/login',
			'https://github.com/login/',
			'https://github.com/login#top',
			'https://github.com/login/device',
			'https://github.com/login/oauth/authorize?client_id=x',
			'https://GitHub.com/login'
		]);
	});

	test('出ない: ほかのページ・/login で始まる別の名前・途中の login・ログアウト', () => {
		no([
			'https://github.com/',
			'https://github.com',
			'https://github.com/login-org/repo',
			'https://github.com/loginx',
			'https://github.com/o/r/blob/main/login',
			'https://github.com/o/login',
			'https://github.com/logout',
			'https://github.com/?next=/login',
			'https://github.com/#/login',
			'https://github.com/users/sign_in'
		]);
	});
});

describe('AC-131-7 GitLab の /users/sign_in(gitlab.com と、先頭のラベルが gitlab のホスト=要件93 契約3 の 3)', () => {
	test('出る', () => {
		yes([
			'https://gitlab.com/users/sign_in',
			'https://gitlab.com/users/sign_in?redirect_to_referer=yes',
			'https://gitlab.com/users/sign_in#login-pane',
			'https://gitlab.example.co.jp/users/sign_in',
			'https://GitLab.Example.co.jp/users/sign_in'
		]);
	});

	test('出ない: ほかのページ・似た道・GitLab とみなさないホスト', () => {
		no([
			'https://gitlab.com/',
			'https://gitlab.com/login',
			'https://gitlab.com/users/sign_in_other',
			'https://gitlab.com/users/sign_up',
			'https://gitlab.com/o/r/-/blob/main/users/sign_in',
			'https://git.example.co.jp/users/sign_in',
			'https://mygitlab.example.com/users/sign_in',
			'https://gitlab/users/sign_in'
		]);
	});
});

describe('AC-131-7 ホストと scheme の守り', () => {
	test('https だけ・似せたホストは出ない・読めない URL は投げずに false', () => {
		no([
			'http://github.com/login',
			'http://gitlab.com/users/sign_in',
			'https://github.com.evil.example/login',
			'https://evilgithub.com/login',
			'https://github.com@evil.example/login',
			'https://example.com/login',
			'file:///github.com/login',
			'about:blank',
			'github.com/login',
			''
		]);
	});
});
