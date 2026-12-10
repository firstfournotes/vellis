/**
 * 要件76(ターミナル)ステージ2 周回3 の受け入れテスト — リンクの計画を受けて開く純関数(docs/requirements/req-76.md
 * 「## ステージ2 の見直し(2026-12-08・由谷)」の 4〜6・「要件92 に合わせた読み替え」の 6。unit プロジェクト)
 *
 * 見る AC:
 * - **AC-76-32 の開く側**: `TerminalView` が親へ渡す計画(`TerminalLinkPlan`=周回1 の `resolveTerminalLink` の値)を受けて、
 *   - `inside`: クリックの後に種類を確かめ、ファイルなら要件92 の開き方(`openFile`=ページが `openForDisplay` →
 *     `workspace.openDocument(doc, 'new-tab')`=既に開いていればそのタブを表に・無ければ今のタブの右。ターミナルは置き換えない)、
 *     フォルダならツリーでそのフォルダを表示(Go to Path と同じ=祖先とそのフォルダを展開・行を選ぶ・Explorer を出してその行へ運ぶ)
 *   - `outside`: 新しい窓(要件60 の Go to Path の revealOutside と同じ規則・材料=親を 1 回 list_dir して種類を見る)
 *   - `not-found`・見つからない・開けない: 要件60 と同じ既存の文言(`GO_TO_NOT_FOUND_MESSAGE`・`GO_TO_BROKEN_LINK_MESSAGE`・
 *     `openFileFailedMessage`・`openInNewWindowFailedMessage`)を 1 回知らせる。ターミナルの出力は変えない(この関数は端末に触れない)
 * - **AC-76-35 の開く側**: 行と桁は、CodeMirror の面で出る種類(`detectFileType(name) === 'text'`=コードのファイルと plain text)の
 *   ときだけ `openFile` に渡す。Markdown・画像・PDF・HTML など行の無い表示には渡さない(先頭から)。root の外(新しい窓)には渡さない
 *
 * 行へ跳ぶ面の側(CodeMirror のカーソルとスクロール)は `src/editor/line-position.acceptance.test.ts` と
 * `src/components/CodeEditor.req76-reveal.wiring.test.ts`、+page の配線は `src/lib/terminal-open-link.page-wiring.acceptance.test.ts`。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-09)
 *
 * ```ts
 * // --- src/lib/terminal-open-link.ts(新規。Tauri・stores・xterm.js を import しない。手段はすべて deps で受ける)
 * import type { TerminalLinkPlan } from './terminal-links';
 * import type { GoToEntry } from './go-to-path';
 * export interface TerminalOpenLinkDeps {
 *   rootUri: string;                                   // 窓の root(file:// か ssh://)。クリックしたときの windowState.root
 *   listDir(uri: string): Promise<GoToEntry[]>;        // 既存の list_dir。reject は「見つからない」
 *   setChildEntries(uri: string, entries: GoToEntry[]): void;   // 降りながら得た一覧を覚える(ツリーの行を生やす=Go to と同じ)
 *   getExpandedDirs(): string[];
 *   setExpandedDirs(uris: string[]): void;             // 既存の展開は閉じない(足すだけ)
 *   selectTreeItem(uri: string): void;
 *   revealInTree(uri: string): void | Promise<void>;   // Explorer を出してその行へ運ぶ(ページ= revealPanel('explorer') → tick → scrollTreeItemIntoView)
 *   openFile(uri: string, position: { line: number; column?: number } | null): Promise<void>;
 *                                                      // 要件92 の開き方(ページ= openForDisplay → 位置があれば revealRequests.request → workspace.openDocument(doc, 'new-tab'))
 *   newWindow(args: { path: string | null; root: string; expandedDirs: [] }): Promise<unknown>;   // 要件59 と同じ実行列
 *   detectFileType(name: string): string;              // 既存の detectFileType
 *   notify(message: string): void;                     // 知らせる(ページ= alert)。1 回の開く操作で高々 1 回
 * }
 * export async function openTerminalLink(plan: TerminalLinkPlan, deps: TerminalOpenLinkDeps): Promise<void>;   // reject しない
 * ```
 *
 * 振る舞い(Go to Path=要件60 の revealInside / revealOutside / revealDotted に揃える):
 * - inside・`.` 始まりのセグメントを含まない: root から 1 階層ずつ list_dir して名前を照合(完全一致 → 大文字小文字を無視)。
 *   - ファイル: `openFile(当たった行の uri, 位置 | null)`。開けない種類(binary)は開かず、祖先を展開して行を選び revealInTree(メッセージなし)
 *   - フォルダ: 祖先とそのフォルダを展開(既存の展開に足す)・その行を選ぶ・revealInTree。ファイルは開かない・新しい窓も開かない
 *   - 途中が無い・途中がファイル・list_dir の失敗 → `GO_TO_NOT_FOUND_MESSAGE`。リンク切れ → `GO_TO_BROKEN_LINK_MESSAGE`
 *   - `openFile` の失敗 → `openFileFailedMessage(err)`
 * - inside・`.` 始まりのセグメントを含む(`.claude/…`=ツリーに行が出ないことがある): 目的地を 1 回 list_dir。通ればフォルダ → 新しい窓
 *   (`{ path: null, root: uri }`。Go to と同じ)、通らなければファイルとして `openFile(uri, 位置 | null)`。開けなければ `GO_TO_NOT_FOUND_MESSAGE`
 * - outside: 親を 1 回 list_dir して照合。フォルダ → `newWindow({ path: null, root: 当たった uri, expandedDirs: [] })`、
 *   ファイル → `newWindow({ path: 当たった uri(binary なら null), root: parentUri, expandedDirs: [] })`。行は渡さない。
 *   見つからない・list_dir の失敗 → `GO_TO_NOT_FOUND_MESSAGE`・リンク切れ → `GO_TO_BROKEN_LINK_MESSAGE`・窓の失敗 → `openInNewWindowFailedMessage(err)`
 * - not-found: list_dir も呼ばずに `GO_TO_NOT_FOUND_MESSAGE`
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - 開く処理はページから切り出した純関数にした(要件60 の `revealPath` と同じ「手段を注入して動く」形)。ページはこれを呼ぶだけ
 *   (配線はソース走査で固定)。+page のマウントは重く、既存の page-wiring も走査で固めている
 * - 「見つからない」の出し方は `notify`(ページは `alert`)。Go to のバーは文書の面の側にあり、ターミナルのタブには描かれない
 *   (要件76 ステージ1 の reviewer P2-1)。文言は要件60 の既存の定数をそのまま使う(新しい文言を作らない)
 * - フォルダは「ツリーで表示」にとどめ、Go to Path のように最初のファイルを開くことはしない(見直し後の 4「フォルダ=ツリーで
 *   そのフォルダを表示」。ターミナルの横に知らないファイルのタブを開かない)。展開・選択・行へ運ぶのは Go to と同じ
 * - 要件92 の開き方は `openFile` の中(ページの `workspace.openDocument(doc, 'new-tab')`)。この関数は「何を開くか」まで。
 *   Go to と違い、今のタブを置き換えないので未保存の確認(confirmDiscard)は要らない
 * - 位置は `detectFileType === 'text'`(CodeMirror の面)のときだけ渡す。Markdown・画像・PDF・HTML は `null`(先頭から=(s2-d))。
 *   ページが位置を一度だけの頼みに積むので、行の無い表示の頼みが残って後で効くことが無い
 * - root の外は新しい窓。行は新しい窓へ運ばない(new_window の引数は要件59 のまま・command を増やさない)。新しい窓では先頭から
 * - root の外で名前が `.` 始まり(`/Users/a/.zshrc`)の扱いは固定しない(list_dir に出ないことがあり、存在を確かめる手段が無い)
 */
import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { detectFileType } from './file-type';
import { GO_TO_BROKEN_LINK_MESSAGE, GO_TO_NOT_FOUND_MESSAGE, type GoToEntry } from './go-to-path';
import { openFileFailedMessage } from './open-document';
import { openInNewWindowFailedMessage } from './open-in-new-window';
import { resolveTerminalLink, type TerminalLinkPlan } from './terminal-links';
import { openTerminalLink, type TerminalOpenLinkDeps } from './terminal-open-link';

// ---------------------------------------------------------------------------
// 偽のファイルシステム(list_dir の結果。`.` 始まりの名前は親の一覧に出さない=要件31 のツリーの規則)
// ---------------------------------------------------------------------------

const ROOT = 'file:///Users/a/proj';
const OUT = 'file:///Users/a/other';
const SSH_ROOT = 'ssh://alice@host:2222/srv/notes';

const dir = (uri: string): GoToEntry => ({ uri, name: uri.slice(uri.lastIndexOf('/') + 1), kind: 'dir' });
const file = (uri: string): GoToEntry => ({ uri, name: uri.slice(uri.lastIndexOf('/') + 1), kind: 'file' });
const brokenLink = (uri: string): GoToEntry => ({
	uri,
	name: uri.slice(uri.lastIndexOf('/') + 1),
	kind: 'symlink',
	link: { target: './gone.md', broken: true },
});

const FS: Record<string, GoToEntry[]> = {
	[ROOT]: [
		dir(`${ROOT}/docs`),
		dir(`${ROOT}/src`),
		file(`${ROOT}/README.md`),
		file(`${ROOT}/app.zip`),
		brokenLink(`${ROOT}/dead.md`),
		file(`${ROOT}/logo.png`),
		file(`${ROOT}/paper.pdf`),
		file(`${ROOT}/page.html`),
	],
	[`${ROOT}/src`]: [dir(`${ROOT}/src/lib`), file(`${ROOT}/src/main.ts`)],
	[`${ROOT}/src/lib`]: [file(`${ROOT}/src/lib/a.ts`), file(`${ROOT}/src/lib/notes.txt`)],
	[`${ROOT}/docs`]: [file(`${ROOT}/docs/guide.md`), dir(`${ROOT}/docs/empty`)],
	[`${ROOT}/docs/empty`]: [],
	// `.github` は親(ROOT)の一覧に出ないが、そのもの(フォルダ)は一覧できる
	[`${ROOT}/.github`]: [dir(`${ROOT}/.github/workflows`)],
	[`${ROOT}/.github/workflows`]: [file(`${ROOT}/.github/workflows/ci.yml`)],
	['file:///Users/a']: [dir(OUT), dir(ROOT)],
	[OUT]: [file(`${OUT}/n.md`), dir(`${OUT}/sub`), file(`${OUT}/Notes.TXT`), file(`${OUT}/bundle.zip`), brokenLink(`${OUT}/dead.md`)],
	[`${OUT}/sub`]: [],
	[SSH_ROOT]: [dir(`${SSH_ROOT}/src`)],
	[`${SSH_ROOT}/src`]: [file(`${SSH_ROOT}/src/app.rs`)],
};

type Deps = TerminalOpenLinkDeps & {
	listDir: ReturnType<typeof vi.fn>;
	setChildEntries: ReturnType<typeof vi.fn>;
	setExpandedDirs: ReturnType<typeof vi.fn>;
	selectTreeItem: ReturnType<typeof vi.fn>;
	revealInTree: ReturnType<typeof vi.fn>;
	openFile: ReturnType<typeof vi.fn>;
	newWindow: ReturnType<typeof vi.fn>;
	notify: ReturnType<typeof vi.fn>;
	expanded: () => string[];
};

function makeDeps(overrides: Partial<TerminalOpenLinkDeps> = {}, rootUri = ROOT, initialExpanded: string[] = []): Deps {
	let expanded = [...initialExpanded];
	const deps = {
		rootUri,
		listDir: vi.fn(async (uri: string) => {
			const entries = FS[uri];
			if (!entries) throw new Error(`No such directory: ${uri}`);
			return entries;
		}),
		setChildEntries: vi.fn(),
		getExpandedDirs: () => [...expanded],
		setExpandedDirs: vi.fn((uris: string[]) => {
			expanded = [...uris];
		}),
		selectTreeItem: vi.fn(),
		revealInTree: vi.fn(),
		openFile: vi.fn(async () => undefined),
		newWindow: vi.fn(async () => 'win-2'),
		detectFileType,
		notify: vi.fn(),
		...overrides,
		expanded: () => expanded,
	};
	return deps as unknown as Deps;
}

const inside = (uri: string, line?: number, column?: number): TerminalLinkPlan => {
	const plan: { kind: 'inside'; uri: string; line?: number; column?: number } = { kind: 'inside', uri };
	if (line !== undefined) plan.line = line;
	if (column !== undefined) plan.column = column;
	return plan;
};

const outside = (uri: string, line?: number): TerminalLinkPlan => {
	const at = uri.lastIndexOf('/');
	const plan: { kind: 'outside'; uri: string; parentUri: string; name: string; line?: number } = {
		kind: 'outside',
		uri,
		parentUri: uri.slice(0, at),
		name: uri.slice(at + 1),
	};
	if (line !== undefined) plan.line = line;
	return plan;
};

/** 何も起きていない(開かない・窓を作らない・ツリーを動かさない)。 */
function expectNothingOpened(d: Deps) {
	expect(d.openFile).not.toHaveBeenCalled();
	expect(d.newWindow).not.toHaveBeenCalled();
	expect(d.selectTreeItem).not.toHaveBeenCalled();
	expect(d.setExpandedDirs).not.toHaveBeenCalled();
	expect(d.revealInTree).not.toHaveBeenCalled();
}

// ---------------------------------------------------------------------------
// inside — ファイル(要件92 の開き方・行の受け渡し)
// ---------------------------------------------------------------------------

describe('AC-76-32 inside のファイル: openFile(当たった行の uri, 位置) で開く(要件92 の開き方はページの openFile)', () => {
	test('コードのファイルに行と桁 → openFile(uri, { line, column })。知らせ・新しい窓は無い', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/src/lib/a.ts`, 12, 3), d);
		expect(d.openFile).toHaveBeenCalledTimes(1);
		expect(d.openFile).toHaveBeenCalledWith(`${ROOT}/src/lib/a.ts`, { line: 12, column: 3 });
		expect(d.notify).not.toHaveBeenCalled();
		expect(d.newWindow).not.toHaveBeenCalled();
	});

	test('行だけ(桁なし)→ openFile(uri, { line })', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/src/main.ts`, 40), d);
		expect(d.openFile).toHaveBeenCalledTimes(1);
		const [uri, position] = d.openFile.mock.calls[0] as [string, { line: number; column?: number } | null];
		expect(uri).toBe(`${ROOT}/src/main.ts`);
		expect(position).not.toBeNull();
		expect(position!.line).toBe(40);
		expect(position!.column).toBeUndefined();
	});

	test('plain text(.txt)にも行を渡す(CodeMirror の面=(s2-d))', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/src/lib/notes.txt`, 2, 1), d);
		expect(d.openFile).toHaveBeenCalledWith(`${ROOT}/src/lib/notes.txt`, { line: 2, column: 1 });
	});

	test('行の指定が無ければ位置は null', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/src/lib/a.ts`), d);
		expect(d.openFile).toHaveBeenCalledWith(`${ROOT}/src/lib/a.ts`, null);
	});

	test.each([
		['Markdown', `${ROOT}/docs/guide.md`],
		['画像', `${ROOT}/logo.png`],
		['PDF', `${ROOT}/paper.pdf`],
		['HTML(描画の面)', `${ROOT}/page.html`],
	])('%s は行の指定があっても位置を渡さない(先頭から=(s2-d)・Raw Source にしない)', async (_label, uri) => {
		const d = makeDeps();
		await openTerminalLink(inside(uri, 7, 2), d);
		expect(d.openFile).toHaveBeenCalledTimes(1);
		expect(d.openFile).toHaveBeenCalledWith(uri, null);
		expect(d.notify).not.toHaveBeenCalled();
	});

	test('名前は大文字小文字を無視して当て、当たった行の綴りで開く(Go to Path と同じ照合)', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/readme.md`), d);
		expect(d.openFile).toHaveBeenCalledWith(`${ROOT}/README.md`, null);
	});

	test('ssh の root でも同じ(接続先の list_dir で確かめ、ssh:// の uri で開く)', async () => {
		const d = makeDeps({}, SSH_ROOT);
		await openTerminalLink(inside(`${SSH_ROOT}/src/app.rs`, 5), d);
		expect(d.openFile).toHaveBeenCalledTimes(1);
		const [uri, position] = d.openFile.mock.calls[0] as [string, { line: number } | null];
		expect(uri).toBe(`${SSH_ROOT}/src/app.rs`);
		expect(position?.line).toBe(5);
		expect(d.listDir.mock.calls.every(([u]) => String(u).startsWith('ssh://alice@host:2222/'))).toBe(true);
	});

	test('開けない種類(binary)は開かず、ツリーでその行を選んで見せる(Go to Path と同じ。知らせは無い)', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/app.zip`, 3), d);
		expect(d.openFile).not.toHaveBeenCalled();
		expect(d.newWindow).not.toHaveBeenCalled();
		expect(d.notify).not.toHaveBeenCalled();
		expect(d.selectTreeItem).toHaveBeenCalledWith(`${ROOT}/app.zip`);
		expect(d.revealInTree).toHaveBeenCalledWith(`${ROOT}/app.zip`);
	});

	test('openFile が失敗したら openFileFailedMessage を 1 回知らせる(reject しない)', async () => {
		const err = new Error('permission denied');
		const d = makeDeps({ openFile: vi.fn(async () => Promise.reject(err)) });
		await expect(openTerminalLink(inside(`${ROOT}/src/main.ts`), d)).resolves.toBeUndefined();
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(openFileFailedMessage(err));
	});
});

// ---------------------------------------------------------------------------
// inside — フォルダ(ツリーで表示)
// ---------------------------------------------------------------------------

describe('AC-76-32 inside のフォルダ: ツリーでそのフォルダを表示する(Go to Path と同じ展開と選択・ファイルは開かない)', () => {
	test('祖先とそのフォルダを展開し、行を選び、Explorer を出してその行へ運ぶ(revealInTree)', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/src/lib`), d);
		expect(d.expanded()).toEqual(expect.arrayContaining([`${ROOT}/src`, `${ROOT}/src/lib`]));
		expect(d.selectTreeItem).toHaveBeenCalledWith(`${ROOT}/src/lib`);
		expect(d.revealInTree).toHaveBeenCalledWith(`${ROOT}/src/lib`);
		expect(d.openFile).not.toHaveBeenCalled();
		expect(d.newWindow).not.toHaveBeenCalled();
		expect(d.notify).not.toHaveBeenCalled();
	});

	test('降りながら得た一覧を覚える(root・祖先・そのフォルダ=ツリーに行が生える)', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/src/lib`), d);
		const remembered = d.setChildEntries.mock.calls.map(([uri]) => uri);
		expect(remembered).toEqual(expect.arrayContaining([ROOT, `${ROOT}/src`, `${ROOT}/src/lib`]));
		const libEntries = d.setChildEntries.mock.calls.find(([uri]) => uri === `${ROOT}/src/lib`)?.[1];
		expect(libEntries).toEqual(FS[`${ROOT}/src/lib`]);
	});

	test('既存の展開は閉じない(足すだけ・重複しない)', async () => {
		const d = makeDeps({}, ROOT, [`${ROOT}/docs`, `${ROOT}/src`]);
		await openTerminalLink(inside(`${ROOT}/src/lib`), d);
		const now = d.expanded();
		expect(now).toEqual(expect.arrayContaining([`${ROOT}/docs`, `${ROOT}/src`, `${ROOT}/src/lib`]));
		expect(now.filter((u) => u === `${ROOT}/src`)).toHaveLength(1);
	});

	test('空のフォルダでも同じ(展開して選ぶだけ・知らせない)', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/docs/empty`), d);
		expect(d.selectTreeItem).toHaveBeenCalledWith(`${ROOT}/docs/empty`);
		expect(d.revealInTree).toHaveBeenCalledWith(`${ROOT}/docs/empty`);
		expect(d.openFile).not.toHaveBeenCalled();
		expect(d.notify).not.toHaveBeenCalled();
	});

	test('フォルダの中に開けるファイルがあっても開かない(Go to Path の「最初のファイルを開く」はしない)', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/docs`), d);
		expect(d.openFile).not.toHaveBeenCalled();
		expect(d.selectTreeItem).toHaveBeenCalledWith(`${ROOT}/docs`);
	});
});

// ---------------------------------------------------------------------------
// inside — 見つからない・リンク切れ
// ---------------------------------------------------------------------------

describe('AC-76-32 / 見直し後の 6: 見つからない・開けないときは要件60 と同じ文言を 1 回だけ知らせ、何も動かさない', () => {
	test('無いファイル → GO_TO_NOT_FOUND_MESSAGE', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/src/nope.ts`, 3), d);
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_NOT_FOUND_MESSAGE);
		expectNothingOpened(d);
	});

	test('途中のフォルダが無い → GO_TO_NOT_FOUND_MESSAGE', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/gone/deeper/a.ts`), d);
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_NOT_FOUND_MESSAGE);
		expectNothingOpened(d);
	});

	test('途中がファイル(README.md/x.md)→ GO_TO_NOT_FOUND_MESSAGE', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/README.md/x.md`), d);
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_NOT_FOUND_MESSAGE);
		expectNothingOpened(d);
	});

	test('list_dir の失敗(権限・切断)→ GO_TO_NOT_FOUND_MESSAGE(生のエラーは出さない)', async () => {
		const d = makeDeps({ listDir: vi.fn(async () => Promise.reject(new Error('Permission denied'))) });
		await expect(openTerminalLink(inside(`${ROOT}/src/main.ts`), d)).resolves.toBeUndefined();
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_NOT_FOUND_MESSAGE);
		expectNothingOpened(d);
	});

	test('リンク切れ → GO_TO_BROKEN_LINK_MESSAGE(開かない)', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/dead.md`), d);
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_BROKEN_LINK_MESSAGE);
		expect(d.openFile).not.toHaveBeenCalled();
		expect(d.newWindow).not.toHaveBeenCalled();
	});

	test('計画が not-found(ssh のターミナルの ~ など)→ list_dir も呼ばずに GO_TO_NOT_FOUND_MESSAGE', async () => {
		const d = makeDeps();
		await openTerminalLink({ kind: 'not-found' }, d);
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_NOT_FOUND_MESSAGE);
		expect(d.listDir).not.toHaveBeenCalled();
		expectNothingOpened(d);
	});
});

// ---------------------------------------------------------------------------
// inside — `.` 始まりのセグメント(ツリーに行が出ないことがある=Go to Path の dotted と同じ)
// ---------------------------------------------------------------------------

describe('AC-76-32 inside の `.` 始まりのパス(.claude/…・.github/…): Go to Path の dotted と同じ規則', () => {
	test('ファイル(一覧に出ない)→ そのまま openFile(uri, 位置)。コードなら行も渡す', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/.github/workflows/ci.yml`, 9), d);
		expect(d.openFile).toHaveBeenCalledTimes(1);
		const [uri, position] = d.openFile.mock.calls[0] as [string, { line: number } | null];
		expect(uri).toBe(`${ROOT}/.github/workflows/ci.yml`);
		expect(position?.line).toBe(9);
		expect(d.notify).not.toHaveBeenCalled();
	});

	test('Markdown(.claude/agents/x.md)は位置なしで openFile', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/.claude/agents/x.md`, 4), d);
		expect(d.openFile).toHaveBeenCalledWith(`${ROOT}/.claude/agents/x.md`, null);
	});

	test('開けなければ(無い)GO_TO_NOT_FOUND_MESSAGE', async () => {
		const d = makeDeps({ openFile: vi.fn(async () => Promise.reject(new Error('No such file'))) });
		await openTerminalLink(inside(`${ROOT}/.claude/missing.md`), d);
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_NOT_FOUND_MESSAGE);
	});

	test('フォルダ(一覧できる)→ ツリーに出せないので、そのフォルダを root にした新しい窓(Go to Path と同じ)', async () => {
		const d = makeDeps();
		await openTerminalLink(inside(`${ROOT}/.github`), d);
		expect(d.newWindow).toHaveBeenCalledTimes(1);
		expect(d.newWindow).toHaveBeenCalledWith({ path: null, root: `${ROOT}/.github`, expandedDirs: [] });
		expect(d.openFile).not.toHaveBeenCalled();
		expect(d.notify).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// outside — 新しい窓(要件60 の revealOutside と同じ規則・材料)
// ---------------------------------------------------------------------------

describe('AC-76-32 outside: 新しい窓(Go to Path の revealOutside と同じ材料。今の窓は動かさない)', () => {
	test('ファイル → 親を root にしてそのファイルを開いた窓。行は渡さない', async () => {
		const d = makeDeps();
		await openTerminalLink(outside(`${OUT}/n.md`, 12), d);
		expect(d.listDir).toHaveBeenCalledWith(OUT);
		expect(d.newWindow).toHaveBeenCalledTimes(1);
		expect(d.newWindow).toHaveBeenCalledWith({ path: `${OUT}/n.md`, root: OUT, expandedDirs: [] });
		expect(d.openFile).not.toHaveBeenCalled();
		expect(d.selectTreeItem).not.toHaveBeenCalled();
		expect(d.setExpandedDirs).not.toHaveBeenCalled();
		expect(d.notify).not.toHaveBeenCalled();
	});

	test('フォルダ → そのフォルダを root にした窓', async () => {
		const d = makeDeps();
		await openTerminalLink(outside(`${OUT}/sub`), d);
		expect(d.newWindow).toHaveBeenCalledWith({ path: null, root: `${OUT}/sub`, expandedDirs: [] });
		expect(d.openFile).not.toHaveBeenCalled();
	});

	test('名前は大文字小文字を無視して当て、当たった行の綴りで開く', async () => {
		const d = makeDeps();
		await openTerminalLink(outside(`${OUT}/notes.txt`), d);
		expect(d.newWindow).toHaveBeenCalledWith({ path: `${OUT}/Notes.TXT`, root: OUT, expandedDirs: [] });
	});

	test('開けない種類(binary)→ path: null(ツリーに載せるだけ=Go to Path と同じ)', async () => {
		const d = makeDeps();
		await openTerminalLink(outside(`${OUT}/bundle.zip`), d);
		expect(d.newWindow).toHaveBeenCalledWith({ path: null, root: OUT, expandedDirs: [] });
	});

	test('見つからない → GO_TO_NOT_FOUND_MESSAGE(窓を作らない)', async () => {
		const d = makeDeps();
		await openTerminalLink(outside(`${OUT}/nope.md`), d);
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_NOT_FOUND_MESSAGE);
		expectNothingOpened(d);
	});

	test('親が一覧できない → GO_TO_NOT_FOUND_MESSAGE', async () => {
		const d = makeDeps();
		await openTerminalLink(outside('file:///Volumes/gone/x.md'), d);
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_NOT_FOUND_MESSAGE);
		expectNothingOpened(d);
	});

	test('リンク切れ → GO_TO_BROKEN_LINK_MESSAGE(窓を作らない)', async () => {
		const d = makeDeps();
		await openTerminalLink(outside(`${OUT}/dead.md`), d);
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(GO_TO_BROKEN_LINK_MESSAGE);
		expect(d.newWindow).not.toHaveBeenCalled();
	});

	test('新しい窓が開けなければ openInNewWindowFailedMessage を 1 回(reject しない)', async () => {
		const err = new Error('window limit');
		const d = makeDeps({ newWindow: vi.fn(async () => Promise.reject(err)) });
		await expect(openTerminalLink(outside(`${OUT}/n.md`), d)).resolves.toBeUndefined();
		expect(d.notify).toHaveBeenCalledTimes(1);
		expect(d.notify).toHaveBeenCalledWith(openInNewWindowFailedMessage(err));
	});
});

// ---------------------------------------------------------------------------
// 周回1 の resolveTerminalLink から通しで
// ---------------------------------------------------------------------------

describe('AC-76-32 / AC-76-35: resolveTerminalLink の計画をそのまま渡して開ける', () => {
	const ctx = { rootUri: ROOT, baseDir: '/Users/a/proj/src', home: '/Users/a' };

	test('相対パス lib/a.ts:12:3(基準=起動したフォルダ src)→ root の配下で行と桁つきで開く', async () => {
		const plan = resolveTerminalLink({ path: 'lib/a.ts', line: 12, column: 3 }, ctx);
		const d = makeDeps();
		await openTerminalLink(plan, d);
		expect(d.openFile).toHaveBeenCalledWith(`${ROOT}/src/lib/a.ts`, { line: 12, column: 3 });
	});

	test('~/other/n.md(root の外)→ 新しい窓', async () => {
		const plan = resolveTerminalLink({ path: '~/other/n.md' }, ctx);
		const d = makeDeps();
		await openTerminalLink(plan, d);
		expect(d.newWindow).toHaveBeenCalledWith({ path: `${OUT}/n.md`, root: OUT, expandedDirs: [] });
	});

	test('../docs(フォルダ)→ ツリーで表示', async () => {
		const plan = resolveTerminalLink({ path: '../docs' }, ctx);
		const d = makeDeps();
		await openTerminalLink(plan, d);
		expect(d.selectTreeItem).toHaveBeenCalledWith(`${ROOT}/docs`);
		expect(d.revealInTree).toHaveBeenCalledWith(`${ROOT}/docs`);
	});
});

// ---------------------------------------------------------------------------
// 純関数であること(ターミナルの出力を変えない・Tauri に触れない)
// ---------------------------------------------------------------------------

describe('見直し後の 6・テストできる形: terminal-open-link.ts は手段を注入で受け、端末にも Tauri にも触れない', () => {
	const src = () => readFileSync(resolve(__dirname, 'terminal-open-link.ts'), 'utf-8');

	test('$lib/ipc・@tauri-apps・stores・@xterm・svelte を import しない', () => {
		const imports = src()
			.split('\n')
			.filter((l) => /^\s*import\b/.test(l))
			.join('\n');
		expect(imports).not.toMatch(/\$lib\/ipc|['"]\.\/ipc['"]|@tauri-apps|stores\/|@xterm\/|from\s+['"]svelte/);
	});

	test('ターミナルへ書かない(terminal_write・paste・write を使わない)', () => {
		expect(src()).not.toMatch(/terminal_write|\.paste\(|\.write\(/);
	});
});
