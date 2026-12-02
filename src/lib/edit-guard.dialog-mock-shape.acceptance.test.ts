/**
 * Issue #769 の番人(2026-12-01 由谷指示・要件#48 追補o の派生)— 保存していない編集の確認の
 * 「本物と偽物の形」をソース走査で固定する。
 *
 * 要件#48 追補o(Issue #766)で、保存していない編集の確認は plugin-dialog の `ask` 2 枚から
 * `message` 1 枚(Save / Don't Save / Cancel)になった(`src/lib/edit-guard.ts`)。ところが
 * 多くの wiring テストが plugin-dialog を `{ ask: vi.fn() }` だけでモックしたままで、
 * (1) `expect(askMock).not.toHaveBeenCalled()` は誰も `ask` を呼ばないので空文、
 * (2) そのテストが dirty の関門を踏むと `message` が無い → TypeError → 追補k の catch で
 *     cancel に落ちて**黙って緑**になりうる、という弱さがあった(reviewer P3-1・2026-10-28)。
 *
 * 判定するもの(いずれもファイルの文字列を読む。実行はしない):
 * - AC-769-1 `src/` の実装(テスト以外の .ts / .svelte)は `@tauri-apps/plugin-dialog` から `ask` を
 *   import しない(確認は `message` 1 枚。`ask` が戻ると、`ask` を持たないモックが黙って cancel に落ちる)
 * - AC-769-2 `src/` のテストで `@tauri-apps/plugin-dialog` を `vi.mock` する工場(factory)は、すべて
 *   `message` を持つ(元の module を広げる `importOriginal` / `importActual` の工場は本物の `message` を
 *   持つので可)。欠くモックが 1 つでもあれば、そのファイル名を挙げて赤
 * - AC-769-3 走査が空振りしていない= plugin-dialog を `vi.mock` するテストは 60 本以上ある(2026-12-01 実測 71 本=本ファイル自身を除く)
 *
 * 判定の弱さ(承知の上): 工場の中に `message` という文字があれば通す(`message: undefined` のような
 * 形は見ない)。意図は「モックの形を忘れていないか」で、`message` の振る舞いの正しさは
 * `edit-guard.single-dialog.wiring.test.ts` / `edit-guard.dialog-failure.wiring.test.ts` が見る。
 *
 * 赤の作り方(test-runner の変異の目安): どれかのテストの工場から `message` を外す → AC-769-2 が赤。
 * 実装のどこかに `import { ask } from '@tauri-apps/plugin-dialog'` を足す → AC-769-1 が赤。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const DIALOG_MODULE = '@tauri-apps/plugin-dialog';

function listFilesRecursive(dirRel: string): string[] {
	const out: string[] = [];
	const walk = (abs: string) => {
		for (const name of readdirSync(abs)) {
			const p = join(abs, name);
			if (statSync(p).isDirectory()) walk(p);
			else out.push(relative(REPO_ROOT, p));
		}
	};
	walk(resolve(REPO_ROOT, dirRel));
	return out.sort();
}

const isTest = (rel: string) => /\.(test|spec)\.ts$/.test(rel);
const isSource = (rel: string) => /\.(ts|svelte)$/.test(rel) && !isTest(rel) && !rel.endsWith('.d.ts');

/** `import { a, b as c } from '@tauri-apps/plugin-dialog'` の名前(`as` の左側)を集める。 */
function dialogImportNames(text: string): string[] {
	const names: string[] = [];
	const re = /import\s*\{([^}]*)\}\s*from\s*['"]@tauri-apps\/plugin-dialog['"]/g;
	for (const m of text.matchAll(re)) {
		for (const spec of m[1]!.split(',')) {
			const name = spec.trim().split(/\s+as\s+/)[0]!.trim();
			if (name) names.push(name);
		}
	}
	return names;
}

/** `vi.mock('@tauri-apps/plugin-dialog', …)` の呼び出し全体(括弧の対応で閉じまで)を切り出す。 */
function dialogMockCalls(text: string): string[] {
	const calls: string[] = [];
	const re = /vi\.mock\(\s*['"]@tauri-apps\/plugin-dialog['"]/g;
	for (const m of text.matchAll(re)) {
		let depth = 0;
		let i = m.index!;
		for (; i < text.length; i++) {
			const c = text[i];
			if (c === '(') depth++;
			else if (c === ')') {
				depth--;
				if (depth === 0) break;
			}
		}
		calls.push(text.slice(m.index!, i + 1));
	}
	return calls;
}

const srcFiles = listFilesRecursive('src');
const sourceFiles = srcFiles.filter(isSource).map((rel) => ({ rel, text: readFileSync(resolve(REPO_ROOT, rel), 'utf8') }));
// 本ファイル自身は AC-769-3 の自己検査に `message` を欠く工場の文字列を持つので、走査から外す
const SELF = 'src/lib/edit-guard.dialog-mock-shape.acceptance.test.ts';
const testFiles = srcFiles
	.filter((rel) => isTest(rel) && rel !== SELF)
	.map((rel) => ({ rel, text: readFileSync(resolve(REPO_ROOT, rel), 'utf8') }));
const mockingTests = testFiles
	.map(({ rel, text }) => ({ rel, calls: dialogMockCalls(text) }))
	.filter(({ calls }) => calls.length > 0);

describe('#769 保存していない編集の確認の本物と偽物の形(ソース走査)', () => {
	test('AC-769-1 src/ の実装は plugin-dialog から ask を import しない(確認は message 1 枚=追補o)', () => {
		const offenders = sourceFiles
			.filter(({ text }) => dialogImportNames(text).includes('ask'))
			.map(({ rel }) => rel);
		expect(offenders, 'plugin-dialog の ask を import する実装ファイル').toEqual([]);
		// 走査の空振り防止: edit-guard.ts は message を import している
		const guard = sourceFiles.find(({ rel }) => rel === 'src/lib/edit-guard.ts');
		expect(guard, 'src/lib/edit-guard.ts が見つかる').toBeDefined();
		expect(dialogImportNames(guard!.text)).toContain('message');
	});

	test('AC-769-2 plugin-dialog を vi.mock するテストの工場はすべて message を持つ(欠くと dirty の関門で黙って cancel に落ちる)', () => {
		const lacking = mockingTests
			.filter(({ calls }) =>
				calls.some((call) => !/\bmessage\b/.test(call) && !/import(Original|Actual)/.test(call))
			)
			.map(({ rel }) => rel);
		expect(lacking, `plugin-dialog の vi.mock に message が無いテスト(${DIALOG_MODULE})`).toEqual([]);
	});

	test('AC-769-3 走査は空振りしていない(plugin-dialog を vi.mock するテストが 60 本以上・ask を import する実装は数えられる)', () => {
		expect(mockingTests.length, 'plugin-dialog を vi.mock するテストの本数').toBeGreaterThanOrEqual(60);
		expect(sourceFiles.length, 'src/ の実装ファイルの数').toBeGreaterThan(100);
		// 切り出しの自己検査: 典型の 1 行の工場と、複数行の工場の両方を正しく読む
		expect(dialogMockCalls("vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn() }));")).toEqual([
			"vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn() }))",
		]);
		expect(
			dialogMockCalls("vi.mock('@tauri-apps/plugin-dialog', () => ({\n\topen: vi.fn(async () => null),\n\tmessage: vi.fn(),\n}));\nconst x = f(1);")
		).toEqual(["vi.mock('@tauri-apps/plugin-dialog', () => ({\n\topen: vi.fn(async () => null),\n\tmessage: vi.fn(),\n}))"]);
		expect(dialogImportNames("import { open as openDialog, ask } from '@tauri-apps/plugin-dialog';")).toEqual(['open', 'ask']);
	});
});
