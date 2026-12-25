/**
 * 要件121 の受け入れテスト — 同じ名前のダイアログ(ExplorerUploadDialog.svelte)のフォーカスと件数
 * (code-review 3 回目の nit 8・9 を直すもの・test-writer 2026-12-21・component プロジェクト・JSDOM。既存のテストは変えない)。
 *
 * - F8: 今はフォーカスを閉じ込めていないので、Tab で背面(Explorer の行など)に出ると、Escape(ダイアログの onkeydown だけで聞いている)が
 *   効かず、答えが返らないまま窓の待ち行列が止まる
 * - F9: 今は見出しの件数が Rust の `upload_conflicts` の返り(入れ子の中も含む全件)の数なので、既存のフォルダに落としたとき、
 *   Keep Both では付け直されるフォルダの中の同名(ぶつからない)まで数えて多めに出る(501 items など)
 *
 * ## 実装への約束(implementer はこれに従う)
 * ### F8 フォーカスを閉じ込める
 * - ダイアログが出ている間、Tab・Shift+Tab はダイアログの 3 つのボタン(DOM の順= Stop・Keep Both・Replace)の中で循環する
 *   (Replace で Tab → Stop・Stop で Shift+Tab → Replace)。背面の要素にフォーカスを出さない
 * - Escape は、フォーカスがどこにあっても(ダイアログの外の要素・body でも)Stop として効く(window か document で聞く)。
 *   1 回の Escape で `onanswer('stop')` は 1 回だけ(ダイアログの中と外の両方で聞いて 2 回にしない)
 * - ダイアログが消えたら(部品の破棄)聞くのをやめる(以後の Escape で `onanswer` を呼ばない)
 * - 出たときのフォーカスは今のまま Replace(既存)
 * ### F9 件数は Keep Both で実際にぶつかるものだけ
 * - `conflicts`(Rust の返りの全件。Replace の合わせに要るので、Rust の `upload_conflicts` と JS の `ui.ask` に渡す配列は変えない)のうち、
 *   ほかの conflict の中(`<それの relPath>/` で始まる)に無いもの=「いちばん上の同名」だけを、見出しの件数と名前の一覧(5 つまで・
 *   残りは `and N more`)にする。Keep Both はちょうどこれらを付け直す(入れ子の中は付け直したフォルダの下でぶつからない)
 *   - 見出し: 1 件 `An item with the same name already exists in <フォルダ名>`・2 件以上 `<N> items with the same names already exist in <フォルダ名>`(文は今のまま)
 * - 入れ子の中の同名(いちばん上の同名のフォルダの中のもの= Replace が合わせるときにだけ関わる)が 1 つ以上あれば、一覧の下に 1 行:
 *   - 1 件 `Replace also applies to 1 item with the same name inside these folders.`
 *   - 2 件以上 `Replace also applies to <M> items with the same names inside these folders.`
 *   入れ子の中の同名が無ければ、この行は出さない
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * - F9 の分け方: ダイアログは答えの前に 1 回だけ出す(AC-121-4)ので、Keep Both 用と Replace 用で 2 つの件数を出し分けることはできない。
 *   見出しと一覧を「いちばん上の同名」(Keep Both でぶつかるもの・利用者が落としたものの名前)にし、Replace だけが関わる入れ子の中の
 *   同名は件数だけを別の 1 行に出す(Replace のときに要る全件の情報は落とさない)。Rust の upload_conflicts の返り(全件)は変えない
 *   (Replace の合わせの対象・既存の acceptance_req121_sshd.rs の期待のまま)
 * - 「いちばん上」は relPath の深さ(`/` の有無)ではなく「ほかの conflict の中に無い」で決める(upload_conflicts は親が無ければ子を
 *   飛ばすので、今は同じ結果になる。親がファイルの同名のときの子の扱いが変わっても数え違えない)
 * - 追加の 1 行の文は推奨の案(英語の UI に合わせた)。文の細かい言い回しは試用で見る(req-121.md の「試用での確認項目」の
 *   「同じ名前のときのダイアログが分かりやすいか」)
 * - F8 は JSDOM の上で `@testing-library/user-event` の tab()(既定のフォーカスの移り=次の tabbable へ。keydown を止めればその移りは起きない)で
 *   確かめる。端だけ止める作りでも、すべての Tab を自分で動かす作りでも通る。背面の代わりに、ダイアログの前後に置いたボタンへ出ないことを見る
 * - 「フォーカスが外にある間の Tab でダイアログに戻す」は指示に無いので固定しない(Escape が外でも効くことで待ち行列は止まらない)
 *
 * ## 赤の源
 * - F8: Tab の keydown を止めないので Replace の次は背面のボタンへ出る。Escape はダイアログの onkeydown だけなので外では効かない
 * - F9: 見出しが `conflicts.length` で、一覧も全件の先頭 5 つ。追加の 1 行が無い
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';

import ExplorerUploadDialog from './ExplorerUploadDialog.svelte';
import type { UploadConflict } from '$lib/explorer-drop';

type Answer = 'replace' | 'keepBoth' | 'stop';

let outsideBefore: HTMLButtonElement;
let outsideAfter: HTMLButtonElement;

function outsideButton(label: string): HTMLButtonElement {
	const b = document.createElement('button');
	b.type = 'button';
	b.textContent = label;
	return b;
}

function mountDialog(conflicts: UploadConflict[], folderName = 'pics') {
	const onanswer = vi.fn<(a: Answer) => void>();
	// 背面の代わり: ダイアログの前と後ろにフォーカスできるボタン(Explorer の行・ほかのパネルのつもり)
	outsideBefore = outsideButton('Outside before');
	document.body.prepend(outsideBefore);
	const view = render(ExplorerUploadDialog, { props: { conflicts, folderName, onanswer } });
	outsideAfter = outsideButton('Outside after');
	document.body.append(outsideAfter);
	return { view, onanswer };
}

const dialog = () => screen.getByRole('dialog');
const button = (name: string) => within(dialog()).getByRole('button', { name });
const activeLabel = () => (document.activeElement as HTMLElement | null)?.textContent?.trim() ?? '(none)';
const inDialog = () => dialog().contains(document.activeElement);
const heading = () => (within(dialog()).getByRole('heading').textContent ?? '').replace(/\s+/g, ' ').trim();
const listed = () =>
	Array.from(dialog().querySelectorAll('ul.names li'))
		.map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim());
const dialogText = () => (dialog().textContent ?? '').replace(/\s+/g, ' ').trim();

const ONE: UploadConflict[] = [{ relPath: 'a.png', existing: 'file' }];

beforeEach(() => {
	vi.useRealTimers();
});

afterEach(() => {
	cleanup();
	outsideBefore?.remove();
	outsideAfter?.remove();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// F8 フォーカスを閉じ込める
// ---------------------------------------------------------------------------

describe('F8 同じ名前のダイアログはフォーカスを閉じ込め、Escape はどこでも Stop', () => {
	it('出たときのフォーカスは Replace(今のまま)', async () => {
		mountDialog(ONE);
		await vi.waitFor(() => expect(document.activeElement).toBe(button('Replace')));
	});

	it('Tab: Replace → Stop → Keep Both → Replace と 3 つのボタンで循環し、背面へ出ない', async () => {
		const user = userEvent.setup();
		mountDialog(ONE);
		await vi.waitFor(() => expect(document.activeElement).toBe(button('Replace')));
		const seen: string[] = [];
		for (let i = 0; i < 6; i++) {
			await user.tab();
			expect(inDialog(), `Tab ${i + 1} keeps the focus in the dialog (now on "${activeLabel()}")`).toBe(true);
			seen.push(activeLabel());
		}
		expect(seen).toEqual(['Stop', 'Keep Both', 'Replace', 'Stop', 'Keep Both', 'Replace']);
		expect(document.activeElement).not.toBe(outsideBefore);
		expect(document.activeElement).not.toBe(outsideAfter);
	});

	it('Shift+Tab: Replace → Keep Both → Stop → Replace と逆に循環し、背面へ出ない', async () => {
		const user = userEvent.setup();
		mountDialog(ONE);
		await vi.waitFor(() => expect(document.activeElement).toBe(button('Replace')));
		const seen: string[] = [];
		for (let i = 0; i < 6; i++) {
			await user.tab({ shift: true });
			expect(inDialog(), `Shift+Tab ${i + 1} keeps the focus in the dialog (now on "${activeLabel()}")`).toBe(true);
			seen.push(activeLabel());
		}
		expect(seen).toEqual(['Keep Both', 'Stop', 'Replace', 'Keep Both', 'Stop', 'Replace']);
	});

	it('Tab で循環している間に答えは出ない(Tab は Stop を押さない)', async () => {
		const user = userEvent.setup();
		const { onanswer } = mountDialog(ONE);
		await vi.waitFor(() => expect(document.activeElement).toBe(button('Replace')));
		for (let i = 0; i < 4; i++) await user.tab();
		expect(onanswer).not.toHaveBeenCalled();
	});

	it('Escape: フォーカスがダイアログの外のボタンにあっても Stop(1 回だけ)', async () => {
		const { onanswer } = mountDialog(ONE);
		outsideAfter.focus();
		expect(document.activeElement).toBe(outsideAfter);
		await fireEvent.keyDown(outsideAfter, { key: 'Escape' });
		expect(onanswer.mock.calls).toEqual([['stop']]);
	});

	it('Escape: フォーカスが body にあっても Stop(1 回だけ)', async () => {
		const { onanswer } = mountDialog(ONE);
		(document.activeElement as HTMLElement | null)?.blur();
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		expect(onanswer.mock.calls).toEqual([['stop']]);
	});

	it('Escape: フォーカスがダイアログのボタンにあるときも Stop は 1 回だけ(中と外で 2 回にしない)', async () => {
		const { onanswer } = mountDialog(ONE);
		button('Keep Both').focus();
		await fireEvent.keyDown(button('Keep Both'), { key: 'Escape' });
		expect(onanswer.mock.calls).toEqual([['stop']]);
	});

	it('ダイアログが消えたあとの Escape では答えない(聞くのをやめる)', async () => {
		const { view, onanswer } = mountDialog(ONE);
		view.unmount();
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		await fireEvent.keyDown(outsideAfter, { key: 'Escape' });
		expect(onanswer).not.toHaveBeenCalled();
	});

	it('Escape 以外のキー(外で文字のキー)では答えない', async () => {
		const { onanswer } = mountDialog(ONE);
		outsideAfter.focus();
		await fireEvent.keyDown(outsideAfter, { key: 'a' });
		expect(onanswer).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// F9 件数は Keep Both で実際にぶつかるもの(いちばん上の同名)だけ
// ---------------------------------------------------------------------------

describe('F9 見出しの件数と名前は、いちばん上の同名(Keep Both でぶつかるもの)だけ。入れ子の中の同名は Replace の 1 行に数だけ', () => {
	it('既存のフォルダ fold(中に同名 3 つ)と x.png → 見出しは 2 件・一覧は fold と x.png・Replace の 1 行は 3 件', () => {
		mountDialog([
			{ relPath: 'fold', existing: 'dir' },
			{ relPath: 'fold/a.txt', existing: 'file' },
			{ relPath: 'fold/n', existing: 'dir' },
			{ relPath: 'fold/n/b.txt', existing: 'file' },
			{ relPath: 'x.png', existing: 'file' }
		]);
		expect(heading()).toBe('2 items with the same names already exist in pics');
		expect(listed()).toEqual(['fold', 'x.png']);
		expect(dialogText()).toContain('Replace also applies to 3 items with the same names inside these folders.');
	});

	it('既存のフォルダ 1 つに中の同名が 500 → 見出しは 1 件(501 にしない)・Replace の 1 行は 500 件', () => {
		const conflicts: UploadConflict[] = [{ relPath: 'photos', existing: 'dir' }];
		for (let i = 0; i < 500; i++) conflicts.push({ relPath: `photos/img-${i}.jpg`, existing: 'file' });
		mountDialog(conflicts);
		expect(heading()).toBe('An item with the same name already exists in pics');
		expect(listed()).toEqual(['photos']);
		expect(dialogText()).toContain('Replace also applies to 500 items with the same names inside these folders.');
		expect(dialogText()).not.toMatch(/501/);
	});

	it('入れ子の中の同名が 1 つ → Replace の 1 行は単数', () => {
		mountDialog([
			{ relPath: 'docs', existing: 'dir' },
			{ relPath: 'docs/c.md', existing: 'file' }
		]);
		expect(heading()).toBe('An item with the same name already exists in pics');
		expect(listed()).toEqual(['docs']);
		expect(dialogText()).toContain('Replace also applies to 1 item with the same name inside these folders.');
	});

	it('入れ子の中の同名が無ければ Replace の 1 行は出さない(見出し・一覧は今のまま)', () => {
		mountDialog([
			{ relPath: 'a.png', existing: 'file' },
			{ relPath: 'docs', existing: 'dir' }
		]);
		expect(heading()).toBe('2 items with the same names already exist in pics');
		expect(listed()).toEqual(['a.png', 'docs']);
		expect(dialogText()).not.toMatch(/Replace also applies/);
	});

	it('いちばん上の同名が 6 つ以上なら一覧は 5 つと and N more(N はいちばん上の残りだけ)。入れ子の中は数えない', () => {
		const conflicts: UploadConflict[] = [];
		for (let i = 1; i <= 7; i++) conflicts.push({ relPath: `f${i}.txt`, existing: 'file' });
		conflicts.push({ relPath: 'box', existing: 'dir' }, { relPath: 'box/in-1.txt', existing: 'file' }, { relPath: 'box/in-2.txt', existing: 'file' });
		mountDialog(conflicts);
		expect(heading()).toBe('8 items with the same names already exist in pics');
		expect(listed()).toEqual(['f1.txt', 'f2.txt', 'f3.txt', 'f4.txt', 'f5.txt', 'and 3 more']);
		expect(dialogText()).toContain('Replace also applies to 2 items with the same names inside these folders.');
	});

	it('名前が前方で一致するだけ(fold と folder・fold.txt)は入れ子に数えない(`fold/` で始まるものだけが中)', () => {
		mountDialog([
			{ relPath: 'fold', existing: 'dir' },
			{ relPath: 'folder', existing: 'dir' },
			{ relPath: 'fold.txt', existing: 'file' },
			{ relPath: 'fold/x', existing: 'file' }
		]);
		expect(heading()).toBe('3 items with the same names already exist in pics');
		expect(listed()).toEqual(['fold', 'folder', 'fold.txt']);
		expect(dialogText()).toContain('Replace also applies to 1 item with the same name inside these folders.');
	});

	it('答えは今のまま(Replace・Keep Both・Stop のボタンがそれぞれを返す)', async () => {
		const { onanswer } = mountDialog([
			{ relPath: 'fold', existing: 'dir' },
			{ relPath: 'fold/a.txt', existing: 'file' }
		]);
		await fireEvent.click(button('Keep Both'));
		await fireEvent.click(button('Replace'));
		await fireEvent.click(button('Stop'));
		expect(onanswer.mock.calls).toEqual([['keepBoth'], ['replace'], ['stop']]);
	});
});
