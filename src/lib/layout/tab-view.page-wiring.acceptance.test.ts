/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— 契約14 の 1 の残り: 画像の Fit / Actual Size・SVG のソース表示・
 * 3D のカメラを、タブを離れる直前に控え、戻って当てる(ソース走査。unit プロジェクト)
 *
 * 由谷の決定(2026-12-01): 契約14 の 3(表でないタブを描いたまま残す)は第3段へ。第2段は「切り替えのたびに作り直し、状態を控えて
 * 戻す」。+page.svelte の控え(`rememberTabView`)と当て直し(`restoreTabView`)がスクロール・検索・Raw Source・再生位置・倍率を
 * 扱っているので、残りの 3 つも同じ 2 つの関数に載せる。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - `+page.svelte` の `rememberTabView` の本体で `imageFit`・`svgSource`・`camera` を `workspace.rememberView(` に渡す
 * - `+page.svelte` の `restoreTabView` の本体で `view.imageFit`・`view.svgSource`・`view.camera` を当てる
 * - `ImageViewer.svelte` は表示の状態を外から入れられる(`$bindable(` の prop=`sizeMode` と `svgViewMode`)。
 *   `ModelViewer.svelte` はカメラを外から入れられる(`$bindable(` の prop=`cameraState`)。bind で外に出すので
 *   ページは DOM を探らずに値を控えられる
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 控え方は bind(props)で固定する。スクロール位置のように DOM から読む手は、画像の表示モードや three.js のカメラには無い
 * - 3D のカメラが null(控えが無い・reload の復元)のときはビューアの初期のカメラ(モデルから決める)=今のまま
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** `function name(` / `async function name(` の本体。 */
function functionBody(src: string, name: string): string {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	expect(at, `+page.svelte must define function ${name}(`).toBeGreaterThanOrEqual(0);
	const open = src.indexOf('{', src.indexOf(')', at));
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') {
			depth--;
			if (depth === 0) return src.slice(open, i + 1);
		}
	}
	throw new Error(`unterminated function ${name}`);
}

describe('契約14 の 1: 離れる直前に控え、戻って当てる(+page.svelte)', () => {
	test('rememberTabView は imageFit・svgSource・camera も workspace.rememberView に渡す', () => {
		const body = functionBody(withoutComments(read('routes/+page.svelte')), 'rememberTabView');
		expect(body).toContain('workspace.rememberView(');
		for (const key of ['imageFit', 'svgSource', 'camera', 'scrollTop', 'findQuery', 'rawSource', 'playbackPosition', 'zoom']) {
			expect(body, `rememberTabView remembers ${key}`).toMatch(new RegExp(`\\b${key}\\b`));
		}
	});

	test('restoreTabView は view.imageFit・view.svgSource・view.camera を当てる', () => {
		const body = functionBody(withoutComments(read('routes/+page.svelte')), 'restoreTabView');
		for (const key of ['imageFit', 'svgSource', 'camera', 'scrollTop', 'rawSource', 'playbackPosition']) {
			expect(body, `restoreTabView restores ${key}`).toMatch(new RegExp(`view\\.${key}\\b`));
		}
	});
});

describe('契約14 の 1: ビューアは表示の状態を外から入れられる(bind)', () => {
	test('ImageViewer.svelte の sizeMode と svgViewMode は $bindable の prop', () => {
		const src = withoutComments(read('components/ImageViewer.svelte'));
		expect(src).toMatch(/\bsizeMode\s*=\s*\$bindable\(/);
		expect(src).toMatch(/\bsvgViewMode\s*=\s*\$bindable\(/);
	});

	test('ModelViewer.svelte の cameraState は $bindable の prop', () => {
		const src = withoutComments(read('components/ModelViewer.svelte'));
		expect(src).toMatch(/\bcameraState\s*=\s*\$bindable\(/);
	});

	// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約15 の 1): ImageViewer / ModelViewer は +page.svelte から TabContent.svelte へ移った
	// (設計記録 §2)。bind: は `.viewer-main` を持つ方(+page か TabContent のどちらか)で見る(AC-55-22 と同じ形)。TabContent にあるときは、
	// ページが <TabContent bind:…> でフォーカス中の pane の値と結ぶ(名前は TabContent の prop の名前でよい。契約14 の 1 は「外から入れられる」こと)。
	test('ビューアの持ち場(+page.svelte か TabContent.svelte)は ImageViewer / ModelViewer に bind: で渡す', () => {
		const page = withoutComments(read('routes/+page.svelte'));
		const src = page.includes('class="viewer-main"') ? page : withoutComments(read('components/layout/TabContent.svelte'));
		expect(src).toMatch(/bind:sizeMode/);
		expect(src).toMatch(/bind:svgViewMode/);
		expect(src).toMatch(/bind:cameraState/);
		if (src !== page) {
			const tag = /<TabContent[\s\S]*?>/.exec(page)?.[0] ?? '';
			expect(tag, '+page.svelte binds the focused pane\'s view state into <TabContent …>').toMatch(/\bbind:\w*[Ss]izeMode\b/);
			expect(tag).toMatch(/\bbind:\w*[Ss]vgViewMode\b/);
			expect(tag).toMatch(/\bbind:\w*[Cc]amera\w*\b/);
		}
	});
});
