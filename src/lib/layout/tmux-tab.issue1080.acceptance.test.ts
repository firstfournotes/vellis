/**
 * Issue #1080 の受け入れテスト — tmux のタブの見出しと title 属性(tooltip)は sanitize した文字・照合は生のまま(AC5・AC6・AC8 の純関数)。
 *
 * main の取り込みで改めた(2026-12-24・区分 A=仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約11 (j)・AC-111-11): 見出しは `tmux: <名前>` → 名前だけ。
 * sanitize の期待と、ssh のタブの tooltip(`tmux: <名前> on <ホスト>`= #1001)は同じ。
 *
 * ## implementer への契約(test-writer 決定 2026-12-23)
 * - `tmuxTabTitle(session)`(`tab-content.ts`)= `sanitizeUntrustedText(session)`(要件111 の前は頭に `tmux: `)。シグネチャは変えない
 *   (src-tauri/tests/acceptance_req96.rs が見ている)
 * - ssh のタブの tooltip= `tmux: <見出し> on ` + `sanitizeUntrustedText(host)`。この Mac のタブの tooltip は null のまま
 * - `content.session`・`content.host`(照合・`tmux_open`・保存)は生のまま。`tmuxFailureEmptiesTab` は生の文と生の名前で照合する
 *
 * ## 赤の源(実装の前)
 * 見出しと tooltip が生のままなので値で赤。照合が生のままであること・普通の名前・ZWJ の絵文字は実装の前から緑(守り)。
 *
 * ## 判断の記録(test-writer 2026-12-23)
 * - 通すと空になる名前のタブの見出し(空になる)は、タブがセッション id を持たず受け入れ基準にも無いので固定しない
 */
import { describe, expect, test } from 'vitest';
import { contentTitle, contentTooltip, isTabContent, sameContent, tmuxContent, tmuxTabTitle } from './tab-content';
import { tabLabels } from './tab-label';
import { emptyWorkspace } from './tabs';
import { findTmuxTab, newTmuxTab, renameTmuxTabs, tmuxFailureEmptiesTab } from './tmux-tabs';
import { tmuxSessionGoneMessage } from '$lib/tmux-panel';

const RAW = 'ev\u202Eil\u200B-work';
const SHOWN = 'evil-work';
const RAW_HOST = 'alice@n\u202Eas\u200B:2222';
const SHOWN_HOST = 'alice@nas:2222';
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';

describe('AC5: tmux のタブの見出しと tooltip は sanitize した文字', () => {
	test('見出し(tmuxTabTitle・contentTitle・tabLabels)', () => {
		expect(tmuxTabTitle(RAW)).toBe(SHOWN);
		expect(contentTitle(tmuxContent(RAW))).toBe(SHOWN);
		expect(tabLabels([{ id: 't1', content: tmuxContent(RAW) }]).t1).toEqual({ title: SHOWN, hint: null, tooltip: null });
	});

	test('名前の改行・タブは落とす(エラーの文と違い、空白にしない)', () => {
		expect(tmuxTabTitle('my\n\twork')).toBe('mywork');
	});

	test('ssh のタブの tooltip は名前もホストも通した文字', () => {
		const content = tmuxContent(RAW, RAW_HOST);
		expect(contentTooltip(content)).toBe(`tmux: ${SHOWN} on ${SHOWN_HOST}`);
		expect(tabLabels([{ id: 't1', content }]).t1.tooltip).toBe(`tmux: ${SHOWN} on ${SHOWN_HOST}`);
	});
});

describe('AC5: 中身の session と host・照合は生のまま', () => {
	test('作ったタブの中身は生の名前とホスト。保存の形で往復しても受け入れる', () => {
		const { workspace, tabId } = newTmuxTab(emptyWorkspace(), RAW, RAW_HOST);
		const content = workspace.tabs[tabId].content;
		expect(content).toEqual({ kind: 'tmux', session: RAW, host: RAW_HOST });
		const restored: unknown = JSON.parse(JSON.stringify(content));
		expect(isTabContent(restored)).toBe(true);
		expect(restored).toEqual(content);
	});

	test('見た目が同じだけの別の名前は、別のタブ', () => {
		const { workspace, tabId } = newTmuxTab(emptyWorkspace(), RAW);
		expect(findTmuxTab(workspace, RAW)).toBe(tabId);
		expect(findTmuxTab(workspace, SHOWN)).toBeNull();
		expect(sameContent(tmuxContent(RAW), tmuxContent(SHOWN))).toBe(false);
		expect(renameTmuxTabs(workspace, SHOWN, 'other')).toBe(workspace);
		expect(renameTmuxTabs(workspace, RAW, 'other').tabs[tabId].content).toEqual({ kind: 'tmux', session: 'other' });
	});
});

describe('AC6: tmuxFailureEmptiesTab は生の文と生の名前で照合する', () => {
	test('ssh のタブ: 生の名前の「もう無い」の文なら空に戻し、通した文では一致しない', () => {
		expect(tmuxFailureEmptiesTab(tmuxSessionGoneMessage(RAW), RAW, 'nas')).toBe(true);
		expect(tmuxFailureEmptiesTab(tmuxSessionGoneMessage(SHOWN), RAW, 'nas')).toBe(false);
	});
});

describe('AC8: 普通の名前・ZWJ の絵文字は今までと同じ', () => {
	test('見出しと tooltip', () => {
		for (const name of ['vellis', 'my work', 'coo:2', '日本語', `${FAMILY} home`]) {
			expect(contentTitle(tmuxContent(name))).toBe(name);
			expect(contentTooltip(tmuxContent(name))).toBeNull();
			expect(contentTooltip(tmuxContent(name, SHOWN_HOST))).toBe(`tmux: ${name} on ${SHOWN_HOST}`);
		}
	});
});
