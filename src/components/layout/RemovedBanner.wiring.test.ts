/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— 契約13 の 1: Viewer を通らない種類(画像・PDF・動画・音声・3D)でも
 * 「file was removed」の帯がそのタブに出る(component プロジェクト・JSDOM にマウント+ +page.svelte のソース走査)
 *
 * 契約13 の 1 で「消えてもタブは閉じない」にした結果、Viewer(Markdown・コード・テキスト・HTML の検索中)を通らないバイナリの
 * ビューアでは、文書と印(`windowState.externalRemoved`)は残るのに帯が出ず、消えたことが分からない(以前は閉じていたので後退)。
 * 帯を Viewer の外の共通の部品にし、+page.svelte の中央(`.viewer-main`)で、Viewer を通らない分岐でも出す。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - 新規 `src/components/layout/RemovedBanner.svelte`。props: `dirty: boolean`・`onClose: () => void`・`onSave?: () => void`
 *   (省略=Save ボタンを出さない。バイナリは書き戻す中身を持たないので Save は出さない)
 * - 描くもの(Viewer の帯と同じ testid・文言・role): `<div class="external-change" data-testid="external-removed-banner" role="alert">`、
 *   文言 `.external-change-text`=dirty なら `This file was deleted outside the app. Your edits have not been saved.`、そうでなければ
 *   `This file was deleted outside the app.`。Save `<button data-testid="external-removed-save">`(onSave があるときだけ・
 *   title=dirty なら `Save your edits to the file again` / `Save the file again`)。Close `<button data-testid="external-removed-close">`
 *   (title=dirty なら `Close the file (your edits are discarded)` / `Close the file`)。Close のクリックで `onClose` を 1 回
 * - `+page.svelte`: `RemovedBanner` を `'../components/layout/RemovedBanner.svelte'` から import し、`.viewer-main` の中・
 *   `{#if windowState.currentDocument}` の分岐で、Viewer を通らないビューア(HtmlViewer・ImageViewer・ModelViewer・VideoViewer・
 *   AudioViewer・PdfViewer)の上に `<RemovedBanner … onClose={…}>` を置く。出す条件は `windowState.externalRemoved`。
 *   `onClose` は `workspace.close(` でそのタブを閉じる(Viewer の帯の Close と同じ動き)。Viewer の分岐には置かない(Viewer が自分の帯を持つ)
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - Viewer の帯はそのまま(既存テスト多数)。共通の部品は Viewer の外(バイナリ)だけに置く。Viewer の帯を部品に置き換えるかは
 *   implementer の裁量(testid・文言が同じなら既存テストは緑)
 * - バイナリの帯に Save は無い(Vellis はバイナリの中身を持たないので「同じパスに書き直す」ができない)。知らせて閉じられる、まで
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import RemovedBanner from './RemovedBanner.svelte';

/** CJK を含まない=英語の判定(要件#51 の走査と同じ考え方)。 */
const CJK = /[　-ヿ㐀-鿿豈-﫿＀-￯]/;

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

const banner = () => screen.getByTestId('external-removed-banner') as HTMLElement;

describe('契約13 の 1: 共通の帯(RemovedBanner)— Viewer の帯と同じ testid・文言・Close', () => {
	it('dirty でない: 帯(role=alert)と文言・Close だけ(Save は onSave 無しで出ない)', () => {
		const onClose = vi.fn();
		render(RemovedBanner, { props: { dirty: false, onClose } });
		const el = banner();
		expect(el.getAttribute('role')).toBe('alert');
		expect(el.classList.contains('external-change')).toBe(true);
		expect(el.querySelector('.external-change-text')?.textContent?.trim()).toBe('This file was deleted outside the app.');
		expect(screen.queryByTestId('external-removed-save')).toBeNull();
		const close = screen.getByTestId('external-removed-close') as HTMLButtonElement;
		expect(close.tagName).toBe('BUTTON');
		expect(close.getAttribute('title')).toBe('Close the file');
		expect(CJK.test(el.textContent ?? '')).toBe(false);
	});

	it('dirty: 未保存の文言と title。onSave があれば Save が出てクリックで onSave', async () => {
		const onClose = vi.fn();
		const onSave = vi.fn();
		render(RemovedBanner, { props: { dirty: true, onClose, onSave } });
		expect(banner().querySelector('.external-change-text')?.textContent?.trim()).toBe(
			'This file was deleted outside the app. Your edits have not been saved.'
		);
		const save = screen.getByTestId('external-removed-save') as HTMLButtonElement;
		expect(save.getAttribute('title')).toBe('Save your edits to the file again');
		expect(screen.getByTestId('external-removed-close').getAttribute('title')).toBe('Close the file (your edits are discarded)');
		await fireEvent.click(save);
		expect(onSave).toHaveBeenCalledTimes(1);
		expect(onClose).not.toHaveBeenCalled();
	});

	it('Close のクリック → onClose が 1 回(Save は呼ばれない)', async () => {
		const onClose = vi.fn();
		const onSave = vi.fn();
		render(RemovedBanner, { props: { dirty: false, onClose, onSave } });
		expect(screen.getByTestId('external-removed-save').getAttribute('title')).toBe('Save the file again');
		await fireEvent.click(screen.getByTestId('external-removed-close'));
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onSave).not.toHaveBeenCalled();
	});
});

// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約15 の 1): ビューアを選ぶ連なり(`.viewer-main` の中身)は +page.svelte から
// TabContent.svelte へ移った(設計記録 §2)。帯の置き場は `.viewer-main` を持つ方(+page か TabContent のどちらか)を走査する
// (find-in-folder.acceptance の AC-55-22 と同じ形)。見ている契約(帯は externalRemoved の条件の中・Viewer の分岐より前・onClose はタブを閉じる)は変えない。
describe('契約13 の 1: ビューアの持ち場(+page.svelte か TabContent.svelte)は Viewer を通らないビューアの上に共通の帯を置く(ソース走査)', () => {
	const strip = (src: string) =>
		src
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
	const pageSrc = () => strip(readFileSync(resolve(__dirname, '../../routes/+page.svelte'), 'utf-8'));
	const tabContentSrc = () => strip(readFileSync(resolve(__dirname, 'TabContent.svelte'), 'utf-8'));
	/** `.viewer-main` を持つ方=ビューアの持ち場。+page.svelte に残っていればそちら、無ければ TabContent.svelte。 */
	const page = () => {
		const p = pageSrc();
		return p.includes('class="viewer-main"') ? p : tabContentSrc();
	};
	/** `{#if cond}` の cond が識別子なら、その `$derived(…)` の本文まで含めた文字列(条件が別名に括られていても見る)。 */
	const conditionText = (src: string, before: string): string => {
		const m = /\{#if\s+([^}]*)\}\s*$/.exec(before);
		if (!m) return before;
		const cond = m[1].trim();
		if (!/^[A-Za-z_$][\w$]*$/.test(cond)) return before;
		const decl = src.indexOf(`const ${cond} = $derived(`);
		if (decl < 0) return before;
		const open = src.indexOf('(', decl);
		let depth = 0;
		for (let i = open; i < src.length; i++) {
			if (src[i] === '(') depth++;
			else if (src[i] === ')' && --depth === 0) return before + src.slice(open, i + 1);
		}
		return before;
	};

	/** `<Name …>` の開始タグ(属性の {…} の中の > で切らない)。 */
	function openingTags(src: string, name: string): string[] {
		const out: string[] = [];
		for (const m of src.matchAll(new RegExp(`<${name}(?=[\\s/>])`, 'g'))) {
			const start = m.index ?? 0;
			let depth = 0;
			for (let i = start; i < src.length; i++) {
				const c = src[i];
				if (c === '{') depth++;
				else if (c === '}') depth = Math.max(0, depth - 1);
				else if (c === '>' && depth === 0) {
					out.push(src.slice(start, i + 1));
					break;
				}
			}
		}
		return out;
	}

	it('RemovedBanner を import し、.viewer-main の中の文書の分岐で externalRemoved を条件に置く', () => {
		const src = page();
		expect(src).toMatch(/import RemovedBanner from '(\.\.\/components\/layout|\.)\/RemovedBanner\.svelte'/);
		const main = src.indexOf('class="viewer-main"');
		expect(main).toBeGreaterThanOrEqual(0);
		const tags = openingTags(src, 'RemovedBanner');
		expect(tags.length, 'at least one <RemovedBanner …> in the viewer host').toBeGreaterThanOrEqual(1);
		for (const tag of tags) {
			const at = src.indexOf(tag);
			expect(at, 'the banner sits inside .viewer-main (after its opening tag)').toBeGreaterThan(main);
			// 直前 400 文字以内に externalRemoved の条件がある({#if windowState.externalRemoved} の中。条件が $derived の別名でもその本文を見る)。
			expect(conditionText(src, src.slice(Math.max(0, at - 400), at))).toContain('windowState.externalRemoved');
			expect(tag).toMatch(/\bonClose=/);
			expect(tag).toMatch(/\bdirty=/);
		}
	});

	it('帯の onClose はタブを閉じる(workspace.close)。Viewer の分岐(<Viewer)より前(バイナリのビューアの側)に置く', () => {
		const src = page();
		const tag = openingTags(src, 'RemovedBanner')[0];
		const at = src.indexOf(tag);
		// onClose の中身(タグの中か、呼んでいる関数の本体)に workspace.close( がある。
		const inline = /onClose=\{([^}]*)\}/.exec(tag)?.[1] ?? '';
		let text = inline;
		const called = /\b([A-Za-z_$][\w$]*)\s*\(/.exec(inline)?.[1];
		if (called && !inline.includes('workspace.close(')) {
			const fn = src.search(new RegExp(`(?:async\\s+)?function\\s+${called}\\s*\\(`));
			if (fn >= 0) {
				const open = src.indexOf('{', src.indexOf(')', fn));
				let depth = 0;
				for (let i = open; i < src.length; i++) {
					if (src[i] === '{') depth++;
					else if (src[i] === '}' && --depth === 0) {
						text += src.slice(open, i + 1);
						break;
					}
				}
			}
		}
		expect(text).toContain('workspace.close(');
		const viewerAt = src.indexOf('<Viewer', src.indexOf('class="viewer-main"'));
		expect(viewerAt).toBeGreaterThanOrEqual(0);
		expect(at, 'the shared banner belongs to the non-Viewer branches').toBeLessThan(viewerAt);
	});
});
