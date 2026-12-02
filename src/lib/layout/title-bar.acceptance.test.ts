/**
 * 要件92 追補a の受け入れテスト(docs/requirements/req-92.md「追補a タイトルバーの帯とサイドバーの切り替え」)—
 * 帯の純関数と定数 `src/lib/layout/title-bar.ts`(unit プロジェクト。契約2・3・8)
 *
 * 帯の高さ・信号機ボタンの分の左の余白・帯に出す文字(=窓のタイトル)は、部品(TitleBar.svelte)やページの中で決めず、
 * ここの純関数と定数で決める(第1段の `side-layout.ts` の `PANEL_HEADER_HEIGHT` と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - 新規 `src/lib/layout/title-bar.ts`:
 *   - `export const TITLE_BAR_HEIGHT = 28`(px。契約2=今の標準のタイトルバーと同じ。本文の広さを変えない)
 *   - `export const TRAFFIC_LIGHTS_INSET = 72`(px。信号機ボタンの分の左の余白。要件56 のスパイクの実測=ボタンは左上 (8,8)・
 *     16×16・3 つが 20 px 間隔 → 右端 64 px。その右に 8 px あける)
 *   - `export function titleBarInset(fullscreen: boolean): number` — フルスクリーンなら `0`(契約8「信号機ボタンの分の左の余白だけ詰める」)、
 *     そうでなければ `TRAFFIC_LIGHTS_INSET`
 *   - `export function windowTitleFor(root: string | null): string` — Rust の `window::title::derive_window_title`(要件17)と同じ規則で、
 *     窓のタイトルと同じ文字を返す(契約3「今の窓のタイトルと同じ文字」):
 *     `null` / 空 → `'vellis'`。`file://` は後ろ全部がパス。他のスキーム(`ssh://`)は最初の `/` からがパス(authority `user@host:port` は
 *     出さない)。スキームが無ければ素のパス。末尾の `/` は無視し、最後の区切りの後ろの名前。名前が空(`/`・`ssh://host/`)→ `'vellis'`。
 *     フォルダ名の `.` はそのまま(拡張子を落とさない)
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 窓のタイトルの出し方: Rust が `set_title` した値を `getCurrentWindow().title()` で読み戻す案もあるが、非同期で root の変わる経路
 *   (init_window・set_root・IPC の switch_root)ごとに読み直しが要る。Rust の `derive_window_title` は root からの純粋な導出なので、
 *   同じ規則の TS の双子 `windowTitleFor(windowState.root || null)` で同じ値を出す(推奨)。Rust 側の unit test の例(空文字・相対パス)を
 *   そのまま含めて、規則の食い違いを機械で見る
 * - 左の余白の値は実測から決めた 72 px(トークンにしない=トークンの名前の追加は別の承認。定数で持つ)
 *
 * ## 実装前に赤になる理由
 * - `$lib/layout/title-bar` が無い(import で落ちる)
 */
import { describe, expect, test } from 'vitest';
import { TITLE_BAR_HEIGHT, TRAFFIC_LIGHTS_INSET, titleBarInset, windowTitleFor } from '$lib/layout/title-bar';

describe('契約2: 帯の高さ', () => {
	test('TITLE_BAR_HEIGHT は 28(今の標準のタイトルバーと同じ)', () => {
		expect(TITLE_BAR_HEIGHT).toBe(28);
	});
});

describe('契約8: 信号機ボタンの分の左の余白はフルスクリーンで詰める', () => {
	test('TRAFFIC_LIGHTS_INSET は 72(スパイクの実測: 3 つのボタンの右端 64 px + 8 px)', () => {
		expect(TRAFFIC_LIGHTS_INSET).toBe(72);
	});

	test('titleBarInset(false) は TRAFFIC_LIGHTS_INSET・titleBarInset(true) は 0', () => {
		expect(titleBarInset(false)).toBe(TRAFFIC_LIGHTS_INSET);
		expect(titleBarInset(true)).toBe(0);
	});
});

describe('契約3: 帯の文字は窓のタイトルと同じ(Rust の derive_window_title と同じ規則)', () => {
	test('root が無い(null / 空文字)ならアプリ名 vellis(Rust の unit test と同じ例)', () => {
		expect(windowTitleFor(null)).toBe('vellis');
		expect(windowTitleFor('')).toBe('vellis');
	});

	test('相対パスは最後の区切りの名前(Rust の unit test と同じ例)', () => {
		expect(windowTitleFor('docs/notes')).toBe('notes');
	});

	test('file:// の root はフォルダ名。末尾の / は無視・フォルダ名の . はそのまま', () => {
		expect(windowTitleFor('file:///Users/x/notes')).toBe('notes');
		expect(windowTitleFor('file:///Users/x/notes/')).toBe('notes');
		expect(windowTitleFor('file:///Users/x/my.notes')).toBe('my.notes');
		expect(windowTitleFor('/Users/x/notes')).toBe('notes');
	});

	test('ssh:// の root は authority(user@host:port)を出さずパスの最後の名前', () => {
		expect(windowTitleFor('ssh://user@host:2222/srv/docs')).toBe('docs');
		expect(windowTitleFor('ssh://host/srv/docs/')).toBe('docs');
	});

	test('名前が空になる root(/・file:///・ssh://host/・ssh://host)はアプリ名 vellis', () => {
		expect(windowTitleFor('/')).toBe('vellis');
		expect(windowTitleFor('file:///')).toBe('vellis');
		expect(windowTitleFor('ssh://host/')).toBe('vellis');
		expect(windowTitleFor('ssh://host')).toBe('vellis');
	});
});
