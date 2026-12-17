/**
 * 要件92 追補a: タイトルバーの帯(窓の Overlay の上にアプリが描く帯)の定数と純関数。
 * 帯の高さ・信号機ボタンの分の左の余白・帯に出す文字は、部品(TitleBar.svelte)やページの中で決めずここで決める。
 */
import { sanitizeUntrustedText } from '../untrusted-text';

/** 帯の高さ(px)。今の標準のタイトルバーと同じ(契約2=本文の広さを変えない)。 */
export const TITLE_BAR_HEIGHT = 28;

/**
 * 信号機ボタンの分の左の余白(px)。要件56 のスパイクの実測: ボタンは左上 (8,8)・16×16・3 つが 20 px 間隔 → 右端 64 px。
 * その右に 8 px あける。
 */
export const TRAFFIC_LIGHTS_INSET = 72;

/** 帯の左の余白。フルスクリーンでは信号機ボタンが出ないので詰める(契約8)。 */
export function titleBarInset(fullscreen: boolean): number {
	return fullscreen ? 0 : TRAFFIC_LIGHTS_INSET;
}

const APP_NAME = 'vellis';

/**
 * 窓のタイトルと同じ文字(契約3)。Rust の `window::title::derive_window_title`(要件17)と同じ規則:
 * `file://` は後ろ全部がパス、他のスキーム(`ssh://`)は最初の `/` からがパス(authority は出さない)、スキームが無ければ
 * 素のパス。末尾の `/` は無視し、最後の区切りの後ろの名前。その名前を sanitizeUntrustedText に通し(Issue #1048。
 * 制御文字・向きを変える文字・見えない文字を出さない)、空ならアプリ名。root そのものは生のまま(照合・開くパス)。
 */
export function windowTitleFor(root: string | null): string {
	if (root === null) return APP_NAME;
	const sep = root.indexOf('://');
	let path: string;
	if (sep < 0) {
		path = root;
	} else {
		const scheme = root.slice(0, sep);
		const rest = root.slice(sep + 3);
		if (scheme === 'file') {
			path = rest;
		} else {
			const slash = rest.indexOf('/');
			path = slash < 0 ? '' : rest.slice(slash);
		}
	}
	const name = sanitizeUntrustedText(path.replace(/\/+$/, '').split('/').pop() ?? '');
	return name === '' ? APP_NAME : name;
}
