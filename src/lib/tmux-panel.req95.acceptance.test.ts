/**
 * 要件95(tmux のパネル)段階1 の受け入れテスト — パネルの純関数と定数(docs/requirements/req-95.md 契約3・4・5・6 の 6・9・10 /
 * AC-95-4・5・12・14 の TS 側。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-05・docs/requirements/req-95-interfaces.md「src/lib/tmux-panel.ts」)
 *
 * ## 判断の記録(test-writer 2026-12-05)
 * - ホイールの行数: deltaMode 1(行)は |deltaY| そのまま・0(px)は行の高さで割って切り上げ・2(ページ)は上限。xterm.js の換算
 *   (1 ノッチ=数行)に合わせつつ、上限 TMUX_WHEEL_MAX_LINES(=Rust の TMUX_SCROLL_MAX_LINES=50)で丸める
 * - 開いている所の記号: here=●・elsewhere=○・none=無し(色だけに頼らない=記号と英語の語の両方)
 * - 「全部を出す」の保存は localStorage の 1 キー `vellis.tmux-panel`({ showAll })。配置(side-layout)とは別のキーにし、要件92 の
 *   保存値の形を変えない
 */
import { describe, expect, test } from 'vitest';
import {
	END_SESSION_BUTTON,
	END_SESSION_CANCEL,
	END_SESSION_TITLE,
	TMUX_EMPTY_IN_FOLDER_MESSAGE,
	TMUX_EMPTY_MESSAGE,
	TMUX_EMPTY_NAME_MESSAGE,
	TMUX_INSTALL_HINT,
	TMUX_LAUNCH_LABELS,
	TMUX_NOT_INSTALLED_MESSAGE,
	TMUX_PANEL_STORAGE_KEY,
	TMUX_REFRESH_INTERVAL_MS,
	TMUX_REMOTE_ROOT_MESSAGE,
	TMUX_REVEAL_TAB_EVENT,
	TMUX_WHEEL_MAX_LINES,
	endSessionMessage,
	openedBadge,
	parseTmuxPanelState,
	serializeTmuxPanelState,
	shouldPollTmux,
	tmuxSessionExistsMessage,
	tmuxSessionGoneMessage,
	tmuxWheelAction,
} from './tmux-panel';
import { CJK } from '$lib/cjk.testkit';

describe('AC-95-12・契約3・9・10: 文言は英語で値固定', () => {
	test('案内と空の文言', () => {
		expect(TMUX_NOT_INSTALLED_MESSAGE).toBe('tmux is not installed.');
		expect(TMUX_INSTALL_HINT).toBe('Install it with: brew install tmux');
		expect(TMUX_REMOTE_ROOT_MESSAGE).toBe('tmux sessions are not available for remote folders.');
		expect(TMUX_EMPTY_IN_FOLDER_MESSAGE).toBe('No tmux sessions in this folder.');
		expect(TMUX_EMPTY_MESSAGE).toBe('No tmux sessions.');
		expect(TMUX_EMPTY_NAME_MESSAGE).toBe('Enter a session name.');
		expect(tmuxSessionExistsMessage('vellis')).toBe('A session named vellis already exists.');
		expect(tmuxSessionGoneMessage('coo:2')).toBe('tmux session coo:2 no longer exists.');
	});

	test('End Session… の確認(契約9 の 1)', () => {
		expect(END_SESSION_TITLE).toBe('End tmux Session?');
		expect(endSessionMessage('vellis')).toBe('“vellis” and everything running in it will be ended.');
		expect(END_SESSION_BUTTON).toBe('End Session');
		expect(END_SESSION_CANCEL).toBe('Cancel');
	});

	test('起動するものの 3 値と英語の名前(契約5 の 3)', () => {
		expect(Object.keys(TMUX_LAUNCH_LABELS).sort()).toEqual(['claude', 'codex', 'shell']);
		// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約7・18・用語「種類」): シェルだけのセッションの種類は
		// `Terminal`(New Session… と「+」のメニューは Claude Code / Codex / Terminal)。前= 'Shell'・後= 'Terminal'。
		expect(TMUX_LAUNCH_LABELS.shell).toBe('Terminal');
		expect(TMUX_LAUNCH_LABELS.claude).toBe('Claude Code');
		expect(TMUX_LAUNCH_LABELS.codex).toBe('Codex');
	});

	test('どれも CJK を含まない(要件51)', () => {
		for (const s of [
			TMUX_NOT_INSTALLED_MESSAGE,
			TMUX_INSTALL_HINT,
			TMUX_REMOTE_ROOT_MESSAGE,
			TMUX_EMPTY_IN_FOLDER_MESSAGE,
			TMUX_EMPTY_MESSAGE,
			TMUX_EMPTY_NAME_MESSAGE,
			END_SESSION_TITLE,
			END_SESSION_BUTTON,
			END_SESSION_CANCEL,
			endSessionMessage('x'),
			tmuxSessionExistsMessage('x'),
			tmuxSessionGoneMessage('x'),
			...Object.values(TMUX_LAUNCH_LABELS),
		]) {
			expect(CJK.test(s), s).toBe(false);
		}
	});
});

describe('AC-95-4: 開いている所の 3 値は記号と英語の語(契約4 の 3)', () => {
	test('here=● here・elsewhere=○ elsewhere・none=無し', () => {
		expect(openedBadge('here')).toEqual({ symbol: '●', text: 'here' });
		expect(openedBadge('elsewhere')).toEqual({ symbol: '○', text: 'elsewhere' });
		expect(openedBadge('none')).toBeNull();
	});
});

describe('AC-95-8: ほかの窓のタブを表にする合図(契約6 の 1 の前半・reviewer P2)', () => {
	test('イベント名は Rust の TMUX_REVEAL_TAB_EVENT と同じ綴り', () => {
		expect(TMUX_REVEAL_TAB_EVENT).toBe('tmux_reveal_tab');
	});
});

describe('AC-95-5: 更新の間隔と条件(契約4 の 5)', () => {
	test('2 秒(定数)', () => {
		expect(TMUX_REFRESH_INTERVAL_MS).toBe(2000);
	});

	test('取り直すのは表に出ていて窓が前面のときだけ', () => {
		expect(shouldPollTmux({ shown: true, windowFocused: true })).toBe(true);
		expect(shouldPollTmux({ shown: false, windowFocused: true })).toBe(false);
		expect(shouldPollTmux({ shown: true, windowFocused: false })).toBe(false);
		expect(shouldPollTmux({ shown: false, windowFocused: false })).toBe(false);
	});
});

describe('AC-95-3: 「全部を出す」の控え(契約4 の 2)', () => {
	test('キーと往復', () => {
		expect(TMUX_PANEL_STORAGE_KEY).toBe('vellis.tmux-panel');
		expect(parseTmuxPanelState(serializeTmuxPanelState({ showAll: true }))).toEqual({ showAll: true });
		expect(parseTmuxPanelState(serializeTmuxPanelState({ showAll: false }))).toEqual({ showAll: false });
		expect(JSON.parse(serializeTmuxPanelState({ showAll: true }))).toEqual({ showAll: true });
	});

	test('無い・壊れている・形が違う → 既定(入れない)', () => {
		expect(parseTmuxPanelState(null)).toEqual({ showAll: false });
		expect(parseTmuxPanelState('')).toEqual({ showAll: false });
		expect(parseTmuxPanelState('{')).toEqual({ showAll: false });
		expect(parseTmuxPanelState('[]')).toEqual({ showAll: false });
		expect(parseTmuxPanelState('{"showAll":"yes"}')).toEqual({ showAll: false });
		expect(parseTmuxPanelState('{"showAll":1}')).toEqual({ showAll: false });
		expect(parseTmuxPanelState('{"other":true}')).toEqual({ showAll: false });
	});
});

describe('AC-95-14: ホイールの判定と行数(契約6 の 6)', () => {
	const ROW = 17;

	test('上限は 50 行(Rust と同じ)', () => {
		expect(TMUX_WHEEL_MAX_LINES).toBe(50);
	});

	test('マウスの報告を求めている端末(mouse 入の tmux)では null=xterm.js に渡す', () => {
		for (const mode of ['x10', 'vt200', 'drag', 'any']) {
			expect(tmuxWheelAction({ deltaY: -100, deltaMode: 0 }, ROW, mode), mode).toBeNull();
			expect(tmuxWheelAction({ deltaY: 3, deltaMode: 1 }, ROW, mode), mode).toBeNull();
		}
	});

	test('報告が無いとき: 上向き(負)は up・下向き(正)は down・0 は null', () => {
		expect(tmuxWheelAction({ deltaY: -3, deltaMode: 1 }, ROW, 'none')).toEqual({ direction: 'up', lines: 3 });
		expect(tmuxWheelAction({ deltaY: 3, deltaMode: 1 }, ROW, 'none')).toEqual({ direction: 'down', lines: 3 });
		expect(tmuxWheelAction({ deltaY: 0, deltaMode: 1 }, ROW, 'none')).toBeNull();
		expect(tmuxWheelAction({ deltaY: 0, deltaMode: 0 }, ROW, 'none')).toBeNull();
	});

	test('行数の換算: 行はそのまま・px は行の高さで割って切り上げ・ページは上限。1 以上・上限以下', () => {
		expect(tmuxWheelAction({ deltaY: -ROW * 3, deltaMode: 0 }, ROW, 'none')).toEqual({ direction: 'up', lines: 3 });
		expect(tmuxWheelAction({ deltaY: -1, deltaMode: 0 }, ROW, 'none')).toEqual({ direction: 'up', lines: 1 });
		expect(tmuxWheelAction({ deltaY: ROW * 2.5, deltaMode: 0 }, ROW, 'none')).toEqual({ direction: 'down', lines: 3 });
		expect(tmuxWheelAction({ deltaY: -0.4, deltaMode: 1 }, ROW, 'none')).toEqual({ direction: 'up', lines: 1 });
		expect(tmuxWheelAction({ deltaY: -1, deltaMode: 2 }, ROW, 'none')).toEqual({ direction: 'up', lines: TMUX_WHEEL_MAX_LINES });
		expect(tmuxWheelAction({ deltaY: -100000, deltaMode: 0 }, ROW, 'none')).toEqual({ direction: 'up', lines: TMUX_WHEEL_MAX_LINES });
		expect(tmuxWheelAction({ deltaY: 999, deltaMode: 1 }, ROW, 'none')).toEqual({ direction: 'down', lines: TMUX_WHEEL_MAX_LINES });
		// 行の高さが分からない(0・NaN)ときも落ちずに 1 行以上
		const odd = tmuxWheelAction({ deltaY: -40, deltaMode: 0 }, 0, 'none');
		expect(odd?.direction).toBe('up');
		expect(odd!.lines).toBeGreaterThanOrEqual(1);
		expect(odd!.lines).toBeLessThanOrEqual(TMUX_WHEEL_MAX_LINES);
	});
});
