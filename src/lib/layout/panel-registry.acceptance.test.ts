/**
 * 要件92 第1段の受け入れテスト(docs/requirements/req-92.md)— AC-92-1: パネルの登録簿(契約2・3)
 * (unit プロジェクト・純関数)
 *
 * 登録簿は契約3 の表の 4 行。`marks` は開発用ビルドだけ(フラグ `ai_marks`=Issue 812)で、フラグが
 * 無効なら登録簿から除かれる。識別子は英小文字の綴り、見出しは英語・大文字表示。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-11-30)
 * ```ts
 * // src/lib/layout/panel-registry.ts
 * export type Side = 'left' | 'right';
 * export type PanelId = 'explorer' | 'recent-files' | 'find-in-folder' | 'marks';
 * export interface PanelDefinition {
 *   id: PanelId;
 *   title: string;          // 見出し(英語・大文字)= 'EXPLORER' | 'RECENT FILES' | 'SEARCH' | 'MARKS'
 *   defaultSide: Side;      // 既定の置き場
 *   defaultVisible: boolean;// 既定で表示するか
 *   flag?: string;          // このフラグが有効なときだけ登録簿に載る(marks = 'ai_marks')
 * }
 * export const PANEL_TABLE: readonly PanelDefinition[];   // 契約3 の 4 行(順もこの順)
 * export const PANEL_IDS: readonly PanelId[];             // PANEL_TABLE の id の列
 * export function panelRegistry(isEnabled: (flag: string) => boolean): PanelDefinition[];
 *   // flag の無い行はいつも・flag のある行は isEnabled(flag) が真のときだけ。順は PANEL_TABLE のまま
 * export function isPanelId(value: unknown): value is PanelId;   // PANEL_IDS に載る文字列か
 * ```
 *
 * ## 判断の記録(test-writer 2026-11-30)
 * - 見出しは登録簿の行に大文字の文字列で持つ(契約2「見出し(英語・大文字表示)」をデータの値で表す。
 *   CSS の text-transform に頼ると登録簿だけ見ても分からない)。View ▸ Panels のメニューの英語名
 *   (Explorer / Recent Files / Search / Marks)は Rust の menu.rs が持つ(契約21)
 * - フラグの名前は `$lib/legacy-features` の `AI_MARKS_FLAG`('ai_marks')と同じ綴りで、登録簿の行は
 *   フラグの名前だけを持ち、判定(isEnabled)は呼ぶ側が渡す(`legacyUi` と同じ分担)
 */
import { describe, expect, test } from 'vitest';
import {
	PANEL_IDS,
	PANEL_TABLE,
	isPanelId,
	panelRegistry,
	type PanelDefinition,
} from './panel-registry';
import { AI_MARKS_FLAG } from '$lib/legacy-features';
import { CJK } from '$lib/cjk.testkit';

const allOn = () => true;
const allOff = () => false;

/** 契約3 の表(識別子・見出し・既定の置き場・既定の表示)。 */
const EXPECTED_TABLE: Omit<PanelDefinition, 'flag'>[] = [
	{ id: 'explorer', title: 'EXPLORER', defaultSide: 'left', defaultVisible: true },
	{ id: 'recent-files', title: 'RECENT FILES', defaultSide: 'left', defaultVisible: true },
	{ id: 'find-in-folder', title: 'SEARCH', defaultSide: 'left', defaultVisible: false },
	{ id: 'marks', title: 'MARKS', defaultSide: 'right', defaultVisible: false },
	// 要件95 段階1 で改めた(2026-12-05 由谷承認・docs/requirements/req-95.md 契約1): 5 行目 tmux(フラグなし・右・既定で表示)。
	// 要件102 ステージ1 で改めた(2026-12-10 由谷承認 1・docs/requirements/req-102.md 契約1 の 1): marks の後・tmux の前に agents(フラグなし・右・既定で表示)。
	// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1・AC-111-1): agents と tmux の 2 行を
	// sessions の 1 行(SESSIONS・右・既定で表示・フラグなし。今の agents の位置)にまとめた。前= agents・tmux の 2 行(6 行)・後= sessions(5 行)。
	{ id: 'sessions', title: 'SESSIONS', defaultSide: 'right', defaultVisible: true },
];

describe('AC-92-1: 登録簿は契約3 の 4 行 + 要件95 の tmux の 5 行と一致する(識別子・見出し・既定の置き場・既定の表示)', () => {
	// 要件102(承認 1): agents が入り 6 行。要件111: agents と tmux が sessions 1 つになり 5 行。
	test('PANEL_TABLE は 5 行で、この順・この値', () => {
		expect(PANEL_TABLE).toHaveLength(5);
		expect(PANEL_TABLE.map(({ id, title, defaultSide, defaultVisible }) => ({ id, title, defaultSide, defaultVisible }))).toEqual(
			EXPECTED_TABLE
		);
	});

	test('PANEL_IDS は表の id の列', () => {
		expect([...PANEL_IDS]).toEqual(['explorer', 'recent-files', 'find-in-folder', 'marks', 'sessions']);
	});

	test('識別子は英小文字とハイフンだけ(契約2)', () => {
		for (const row of PANEL_TABLE) expect(row.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
	});

	test('見出しは英語の大文字(契約2・要件51)', () => {
		for (const row of PANEL_TABLE) {
			expect(row.title).not.toMatch(CJK);
			expect(row.title).toBe(row.title.toUpperCase());
			expect(row.title.trim().length).toBeGreaterThan(0);
		}
	});

	test('marks だけがフラグ ai_marks を持ち、ほかの 3 行はフラグを持たない', () => {
		const marks = PANEL_TABLE.find((r) => r.id === 'marks');
		expect(marks?.flag).toBe(AI_MARKS_FLAG);
		expect(AI_MARKS_FLAG).toBe('ai_marks');
		for (const row of PANEL_TABLE.filter((r) => r.id !== 'marks')) expect(row.flag).toBeUndefined();
	});

	test('Recent Files は Explorer の下(表の順で explorer → recent-files → find-in-folder)', () => {
		const left = PANEL_TABLE.filter((r) => r.defaultSide === 'left').map((r) => r.id);
		expect(left).toEqual(['explorer', 'recent-files', 'find-in-folder']);
	});
});

describe('AC-92-1: panelRegistry(isEnabled) — ai_marks が無効なら marks が除かれる', () => {
	// 要件102(承認 1): agents が入り 6 行 / 5 行。要件111(契約1): sessions 1 つで 5 行 / 4 行。
	test('全部有効 → 5 行(表と同じ順)', () => {
		expect(panelRegistry(allOn).map((r) => r.id)).toEqual(['explorer', 'recent-files', 'find-in-folder', 'marks', 'sessions']);
	});

	test('全部無効 → marks を除く 4 行', () => {
		expect(panelRegistry(allOff).map((r) => r.id)).toEqual(['explorer', 'recent-files', 'find-in-folder', 'sessions']);
	});

	test('isEnabled には ai_marks だけを聞く(他のフラグ名は聞かない)', () => {
		const asked: string[] = [];
		panelRegistry((name) => {
			asked.push(name);
			return true;
		});
		expect(new Set(asked)).toEqual(new Set([AI_MARKS_FLAG]));
	});

	// 要件102(承認 1): agents が入り 6 行 / 5 行。要件111(契約1): 5 行 / 4 行。
	test('ai_marks だけ真 → 5 行・ai_marks だけ偽 → 4 行(他のフラグの真偽は関係ない)', () => {
		expect(panelRegistry((n) => n === AI_MARKS_FLAG)).toHaveLength(5);
		expect(panelRegistry((n) => n !== AI_MARKS_FLAG)).toHaveLength(4);
	});

	test('返る行は表の行と同じ値(見出し・置き場・表示)で、呼ぶたびに新しい配列(表を書き換えない)', () => {
		const a = panelRegistry(allOn);
		const b = panelRegistry(allOn);
		expect(a).not.toBe(b);
		expect(a).toEqual(b);
		expect(a.map(({ id, title, defaultSide, defaultVisible }) => ({ id, title, defaultSide, defaultVisible }))).toEqual(
			EXPECTED_TABLE
		);
		a.pop();
		expect(PANEL_TABLE).toHaveLength(5); // 要件102(承認 1)・要件111(契約1)
	});
});

describe('AC-92-1: isPanelId — 登録簿の識別子だけを通す(契約2「登録簿に無い識別子は捨てる」の材料)', () => {
	// 要件102(承認 1): agents を足して 6 つ。要件111(契約1): agents・tmux が sessions になり 5 つ。
	test('5 つの識別子は真', () => {
		for (const id of ['explorer', 'recent-files', 'find-in-folder', 'marks', 'sessions']) expect(isPanelId(id)).toBe(true);
	});

	test('知らない綴り・大文字・空・非文字列は偽', () => {
		// 要件111(契約1): もう無い agents・tmux も偽。
		for (const v of ['agents', 'tmux', 'Sessions', 'outline', 'Explorer', 'recent_files', '', ' explorer', null, undefined, 1, {}, ['explorer']]) {
			expect(isPanelId(v), String(v)).toBe(false);
		}
	});
});
