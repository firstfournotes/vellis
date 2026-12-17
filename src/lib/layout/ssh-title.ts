/**
 * 要件107: ターミナルのタブで ssh しているとき、つないでいるホストの名前をタブの名前と窓のタイトルに出す(ページ側)。
 *
 * ホストを見つけるのは Rust(`terminal_ssh_status`。端末の前面のプロセスが ssh なら、その接続先)。ページはフォーカスの
 * あるタブのセッションの番号だけを渡し(契約4 の 2)、答え(セッションの番号 → ホスト)からタブの名前と帯の文字を作る。
 * 窓の名前(Window メニュー・Mission Control)は同じ command の中で Rust が変える(契約3 の 2)。
 *
 * ここは純関数と見る間隔の仕組みだけ(Tauri を import しない。名前は保存しない=契約5 の 2)。
 */
import type { TabId } from './tabs';
import { sanitizeUntrustedText } from '../untrusted-text';

/** Rust の `SshHost` の JSON と同じ形。user は接続先に `user@` と打ったときだけ。 */
export type SshHost = { host: string; user: string | null };

/** 見る間隔(契約1 の 5。Agents の窓と同じ約 2 秒)。 */
export const SSH_POLL_INTERVAL_MS = 2000;

/** ホストを聞く command。 */
export const SSH_STATUS_COMMAND = 'terminal_ssh_status';

/** 窓のタイトルの今の名前とホストの間(em dash の前後に空白。Rust の SSH_TITLE_SEPARATOR と同じ)。 */
const SSH_TITLE_SEPARATOR = ' — ssh: ';

/** タブの名前(契約2 の 1): `ssh: <ホスト>`。利用者は出さない。 */
export function sshTabTitle(h: SshHost): string {
	return `ssh: ${h.host}`;
}

/** マウスを乗せたときの説明(契約2 の 2): `ssh: <利用者>@<ホスト>`(利用者が無ければ `ssh: <ホスト>`)。 */
export function sshTabTooltip(h: SshHost): string {
	return h.user === null ? sshTabTitle(h) : `ssh: ${h.user}@${h.host}`;
}

/** 窓のタイトル(契約3 の 1): フォーカスのタブが ssh なら `<今の名前> — ssh: <ホスト>`。Rust の window_title_with_ssh と同じ。 */
export function windowTitleWithSsh(base: string, h: SshHost | null): string {
	return h === null ? base : `${base}${SSH_TITLE_SEPARATOR}${h.host}`;
}

/**
 * ssh の root(`ssh://[user@]host[:port]/path`)のホスト(契約3 の追補 4)。利用者とポートは捨てる(user は null)。
 * IPv6 は角括弧ごと。ssh の root でない・null(履歴の選択の画面)・ホストが空なら null。Rust の root_ssh_host と同じ。
 * Issue #1048 AC8: 角括弧・ポートは生の文字で見てから、ホストを sanitizeUntrustedText に通す(長さでは切らない)。空なら null。
 */
export function rootSshHost(root: string | null): SshHost | null {
	if (root === null || !root.startsWith('ssh://')) return null;
	const authority = root.slice('ssh://'.length).split('/')[0];
	const at = authority.lastIndexOf('@');
	const hostPort = at < 0 ? authority : authority.slice(at + 1);
	let host: string;
	if (hostPort.startsWith('[')) {
		const end = hostPort.indexOf(']');
		host = end < 0 ? hostPort : hostPort.slice(0, end + 1);
	} else {
		host = hostPort.split(':')[0];
	}
	const shown = sanitizeUntrustedText(host);
	return shown === '' ? null : { host: shown, user: null };
}

/** 帯に足すホスト(契約3 の追補 5): フォーカスのタブの ssh のホストがあればそれ、無ければ root のホスト。Rust の window_ssh_host と同じ。 */
export function windowSshHost(root: string | null, focused: SshHost | null): SshHost | null {
	return focused ?? rootSshHost(root);
}

/** タブ id → セッション番号と、セッション番号 → ホスト(command の答え)から、タブ id → ホスト(ホストのあるタブだけ)。 */
export function sshHostsByTab(
	sessions: ReadonlyMap<TabId, number>,
	hosts: Readonly<Record<number, SshHost>>
): Record<TabId, SshHost> {
	const out: Record<TabId, SshHost> = {};
	for (const [tabId, sessionId] of sessions) {
		const h = hosts[sessionId];
		if (h) out[tabId] = h;
	}
	return out;
}

export interface SshStatusPollerDeps {
	/** ページでは invoke(SSH_STATUS_COMMAND, { focused })。 */
	query: (focused: number | null) => Promise<Record<number, SshHost>>;
	/** query の答えをそのまま渡す。 */
	onHosts: (hosts: Record<number, SshHost>) => void;
	/** 窓が見えているか(最小化・隠すでない)。 */
	isVisible: () => boolean;
	/** 省略時は globalThis.setInterval。 */
	setInterval?: (fn: () => void, ms: number) => unknown;
	/** 省略時は globalThis.clearInterval。 */
	clearInterval?: (handle: unknown) => void;
}

export interface SshStatusPoller {
	/** 見える間 SSH_POLL_INTERVAL_MS ごとに見る(見えていれば、すぐ 1 回見る)。 */
	start(): void;
	/** 以後は見ない。 */
	stop(): void;
	/** フォーカスのタブのセッション番号(無ければ null)。見えていれば待たずにすぐ見る。 */
	focusChanged(focused: number | null): void;
	/** 窓の見え方が変わったかもしれない。見えるようになったら、すぐ 1 回見る。 */
	visibilityChanged(): void;
}

/**
 * 見る仕組み(契約1 の 5)。周期は窓が見えている間だけ query し、すぐ見た回(フォーカスが替わった・見えるようになった)
 * からまた数え直す。問い合わせは同時に 1 本まで: 答えを待つ間に来た問い合わせは印だけを立て、返ったら(成功でも失敗でも)
 * 見えていて止めていなければ、最新の focused で 1 回だけ聞く。聞けなかった回は捨て、次の周期で見る。
 */
export function createSshStatusPoller(deps: SshStatusPollerDeps): SshStatusPoller {
	const setTimer = deps.setInterval ?? ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms));
	const clearTimer =
		deps.clearInterval ?? ((handle: unknown) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>));
	let running = false;
	let focused: number | null = null;
	let shown = false;
	let timer: unknown = null;
	let asked = 0;
	/** 答えを待っている問い合わせがある(同時に 1 本まで)。 */
	let busy = false;
	/** 答えを待つ間に次の問い合わせが来た。返ったら最新の focused で 1 回だけ聞く。 */
	let again = false;

	function ask() {
		if (busy) {
			again = true;
			return;
		}
		busy = true;
		const n = ++asked;
		const settle = () => {
			busy = false;
			if (!again) return;
			again = false;
			// 隠れている・止めたなら聞かない(見えるようになったら visibilityChanged で聞く)。
			if (running && deps.isVisible()) ask();
		};
		deps.query(focused).then(
			(hosts) => {
				try {
					if (running && n === asked) deps.onHosts(hosts);
				} catch {
					// 渡した先の失敗で問い合わせを止めない(busy を戻し、未処理の reject も出さない)。次の回で取り戻す。
				}
				settle();
			},
			() => settle()
		);
	}

	function tick() {
		shown = deps.isVisible();
		if (running && shown) ask();
	}

	function restartTimer() {
		if (timer !== null) clearTimer(timer);
		timer = running ? setTimer(tick, SSH_POLL_INTERVAL_MS) : null;
	}

	/** 見えていれば今すぐ見て、周期をそこから数え直す。 */
	function askNow() {
		shown = deps.isVisible();
		if (!running || !shown) return;
		ask();
		restartTimer();
	}

	return {
		start() {
			if (running) return;
			running = true;
			restartTimer();
			askNow();
		},
		stop() {
			running = false;
			restartTimer();
		},
		focusChanged(next) {
			focused = next;
			askNow();
		},
		visibilityChanged() {
			const wasShown = shown;
			shown = deps.isVisible();
			if (shown && !wasShown) askNow();
		}
	};
}
