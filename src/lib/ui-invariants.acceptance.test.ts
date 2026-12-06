/**
 * 要件#56 の受け入れテスト(docs/requirements/req-56.md)— 不変の固定(AC-56-11〜17)
 *
 * 「UI の作り直し(見た目の刷新)」は機能・操作・文言・掴み手・iframe・印刷・`src/markdown/**`・依存を
 * 変えない(契約 5・6・7)。本ファイルはそれらを**再起案時点(2026-11-02・main `a95a27c`。本ブランチの
 * 土台 `a6e834f` でも同じ値)の実測値**で固定する。見た目の良し悪しは一切見ない(人間ゲート)。
 *
 * 判定するもの:
 * - AC-56-11 依存追加ゼロ= `package.json` の dependencies / devDependencies と `Cargo.toml` の
 *   `[dependencies]` に、再起案時点の集合に無い名前が増えていない(鍵の集合で判定。`serde_json` に
 *   `features = ["preserve_order"]` を足すこと・`scripts` に `theme:css` を足すことは依存の追加ではない)
 * - AC-56-12 掴み手の不変= `src/components/*.svelte` の `data-testid` の値の集合(52 箇所・52 種)と
 *   `aria-label` の値の集合(39 箇所・29 種)が減っていない
 * - AC-56-13 文言の不変= `menu.rs` の文字列リテラル(新しいメニュー項目のラベルを含む)に CJK が無い
 *   (要件#51 の値固定テスト 28 + 12 件が無改変で緑なことは reviewer 照合)
 * - AC-56-14 iframe まわりの不変= `HtmlViewer.svelte` と `html-viewer.ts` の SHA-256
 * - AC-56-15 `tauri.conf.json` の不変= `app.windows[0]` は 4 項目だけ(Overlay の鍵の**追加なし**=
 *   2026-11-02 のスパイクで Overlay は取り下げ)・窓は 1 つ・`app.security.csp` は不変・窓の生成 2 箇所に
 *   `title_bar_style(` が無い
 * - AC-56-16 `print.css` の不変= SHA-256 と `var(--` 参照 0 件
 * - AC-56-17 `src/markdown/**` の不変= `renderer.ts` 以外のファイル集合と SHA-256・`renderer.ts` の export
 *
 * 判定しないもの: AC-56-10(記号アイコンの撤去)は第2段で別のテストにする(本ファイルには無い)。
 *
 * 測り方(2026-11-02 実測・いずれもリポジトリ直下で):
 * - 依存= `node -e 'const p=require("./package.json");console.log(Object.keys(p.dependencies).sort(),Object.keys(p.devDependencies).sort())'`・
 *   `awk '/^\[dependencies\]/{s=1;next}/^\[/{s=0}s && /^[a-zA-Z0-9_-]+ *=/{sub(/ *=.*\/,"");print}' src-tauri/Cargo.toml`
 *   (31 名。要件の脚注 [^deps] は「26 行」と書くが、名前を数えると 31。`[target.'cfg(target_os = "macos")'.dependencies]` は別節なので数えない)
 * - 掴み手= `grep -o -E 'data-testid="[^"]+"' src/components/*.svelte | wc -l`(52)・`grep -o 'aria-label=' src/components/*.svelte | wc -l`(39)
 * - SHA= `shasum -a 256 <path>`(要件の脚注 [^sha] と一致)・`find src/markdown -type f | sort | xargs shasum -a 256`
 *
 * 本ファイルは「不変」を固定するので、実装前から緑である(意図どおり。赤になるのは本要件の実装が
 * 不変の範囲に手を入れたとき)。
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');

function readText(rel: string): string {
	return readFileSync(resolve(REPO_ROOT, rel), 'utf8');
}

function sha256(rel: string): string {
	return createHash('sha256').update(readFileSync(resolve(REPO_ROOT, rel))).digest('hex');
}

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

/**
 * 横断の検査の対象= `src/components/` の下を**フォルダごとたどって**読む(`layout/` も今後のフォルダも)。テスト(`*.test.ts` ほか)と
 * `__fixtures__/`(テスト用のホスト)は除く。
 *
 * 要件92 #890 で改めた(2026-12-06 由谷承認 (as)): 以前は `src/components/*.svelte` の直下だけを読み、第1段で足した `layout/` の部品が
 * 掴み手の検査から外れていた(reviewer の P3-6)。加えて `src/routes/` の `.svelte`(`+page.svelte`)も読む。要件92 第1段と #889 で
 * パネルの見出しの操作(RECENT FILES の Clear・EXPLORER の ⌕ ↑・SEARCH の Close・MARKS の Close)が部品から `+page.svelte` の
 * `actions` snippet へ移ったので、それらの `data-testid` / `aria-label` を集合から外さずに固定し続けるため(判断の記録=test-writer
 * 2026-12-06。代案=移った掴み手を集合から外す。(ar) の「判定を弱めない」に反するので採らない)。
 * `name` はフォルダからの相対パス(`layout/Sidebar.svelte`・`routes/+page.svelte`)。
 */
function componentSources(): Array<{ name: string; text: string }> {
	const roots = [
		{ dir: resolve(REPO_ROOT, 'src/components'), prefix: '' },
		{ dir: resolve(REPO_ROOT, 'src/routes'), prefix: 'routes/' },
	];
	const out: Array<{ name: string; text: string }> = [];
	const walk = (abs: string, rel: string) => {
		for (const entry of readdirSync(abs, { withFileTypes: true })) {
			if (entry.name === '__fixtures__' || entry.name.startsWith('.')) continue;
			const p = join(abs, entry.name);
			const r = rel + entry.name;
			if (entry.isDirectory()) {
				walk(p, `${r}/`);
				continue;
			}
			if (!entry.name.endsWith('.svelte')) continue;
			if (/\.(test|spec)\.(ts|js)$/.test(entry.name) || /\.svelte\.(test|spec)\./.test(entry.name)) continue;
			out.push({ name: r, text: readFileSync(p, 'utf8') });
		}
	};
	for (const { dir, prefix } of roots) walk(dir, prefix);
	return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** 行コメント(`//`。`://` は除く)を落とす(acceptance_req63.rs の strip_line_comments と同じ)。 */
function stripRustLineComments(src: string): string {
	return src
		.split('\n')
		.map((line) => {
			for (let i = 0; i + 1 < line.length; i += 1) {
				if (line[i] === '/' && line[i + 1] === '/' && (i === 0 || line[i - 1] !== ':')) return line.slice(0, i);
			}
			return line;
		})
		.join('\n');
}

// ---------------------------------------------------------------------------
// AC-56-11 — 依存追加ゼロ
// ---------------------------------------------------------------------------

const PACKAGE_DEPENDENCIES = [
	// 要件74 第1段(2026-11-16・契約20 (am) 決定)= CodeMirror 6 の部品 6 つ(要件側更新=req-74.md 棚卸し 1)。
	'@codemirror/commands',
	'@codemirror/language',
	'@codemirror/language-data',
	'@codemirror/state',
	'@codemirror/view',
	'@lezer/highlight',
	'@shikijs/rehype',
	'@tauri-apps/api',
	'@tauri-apps/plugin-dialog',
	'@tauri-apps/plugin-opener',
	// 要件76 で改めた(2026-12-01 由谷承認): xterm.js 一式 5 つ=4 つ+addon-unicode11(契約19・起案時判断 (g)・絵文字の幅=2026-12-01 由谷承認)。
	'@xterm/addon-fit',
	'@xterm/addon-search',
	'@xterm/addon-unicode11',
	'@xterm/addon-webgl',
	'@xterm/xterm',
	// 要件74 第2段 2-5(2026-11-17 仮・契約20・棚卸し 1=承認済み (r)(as)): 撤去で hast-util-to-mdast を外した
	'mdast-util-to-markdown',
	'mdast-util-to-string',
	'mermaid',
	// 要件74 第2段 2-1(2026-11-17・仮の前提=判断 3 で prosemirror-schema-list を含む・契約20 (D))= ProseMirror の部品 9 つ(要件側更新=req-74.md 棚卸し 1)。
	'prosemirror-commands',
	'prosemirror-dropcursor',
	'prosemirror-gapcursor',
	'prosemirror-history',
	'prosemirror-inputrules',
	'prosemirror-keymap',
	'prosemirror-model',
	'prosemirror-schema-list',
	'prosemirror-state',
	'prosemirror-tables',
	'prosemirror-transform',
	'prosemirror-view',
	'rehype-parse',
	'rehype-raw',
	'rehype-sanitize',
	'rehype-stringify',
	'remark-gfm',
	'remark-parse',
	'remark-rehype',
	'three',
	'unified',
	'unist-util-visit',
] as const;

const PACKAGE_DEV_DEPENDENCIES = [
	'@sveltejs/adapter-static',
	'@sveltejs/kit',
	'@sveltejs/vite-plugin-svelte',
	'@tauri-apps/cli',
	'@testing-library/svelte',
	'@testing-library/user-event',
	'@types/hast',
	'@types/mdast',
	'@types/node',
	'@types/three',
	'@wdio/cli',
	'@wdio/globals',
	'@wdio/local-runner',
	'@wdio/mocha-framework',
	'@wdio/spec-reporter',
	'expect-webdriverio',
	'happy-dom',
	'jsdom',
	'shiki',
	'svelte',
	'svelte-check',
	'tsx',
	'typescript',
	'vite',
	'vitest',
	'webdriverio',
] as const;

const CARGO_DEPENDENCIES = [
	'async-trait',
	'bytes',
	'chrono',
	'clap',
	'dirs',
	'hidapi',
	'http',
	'libc',
	'mime_guess',
	'notify',
	'percent-encoding',
	// 要件76 で改めた(2026-12-01 由谷承認): PTY の crate `portable-pty` 0.9(契約19・起案時判断 (g))。
	'portable-pty',
	'regex',
	'reqwest',
	'russh',
	'russh-sftp',
	// 要件93 で改めた(2026-12-04 由谷承認): キーチェーンの crate `security-framework` 3.x(契約13 の 1・起案時判断 (n))。
	'security-framework',
	'serde',
	'serde_json',
	'sha2',
	'similar',
	'strsim',
	'tauri',
	'tauri-plugin-dialog',
	'tauri-plugin-opener',
	'tauri-plugin-webdriver',
	'tauri-plugin-window-state',
	'thiserror',
	'tokio',
	'toml',
	'tracing',
	'tracing-subscriber',
	'ulid',
] as const;

/** `[dependencies]` 節(次の `[` で始まる行まで)の `name = …` の name。 */
function cargoDependencyNames(): string[] {
	const lines = readText('src-tauri/Cargo.toml').split('\n');
	const names: string[] = [];
	let inSection = false;
	for (const line of lines) {
		if (/^\[/.test(line)) {
			inSection = line.trim() === '[dependencies]';
			continue;
		}
		if (!inSection) continue;
		const m = line.match(/^([A-Za-z0-9_-]+)\s*=/);
		if (m) names.push(m[1]);
	}
	return names.sort();
}

function added(actual: readonly string[], expected: readonly string[]): string[] {
	const known = new Set(expected);
	return actual.filter((n) => !known.has(n));
}

describe('AC-56-11 依存追加ゼロ(契約 5・7): package.json と Cargo.toml に再起案時点に無い依存が増えていない', () => {
	test(`package.json の dependencies(${PACKAGE_DEPENDENCIES.length})に追加が無い`, () => {
		const pkg = JSON.parse(readText('package.json')) as { dependencies?: Record<string, string> };
		expect(added(Object.keys(pkg.dependencies ?? {}), PACKAGE_DEPENDENCIES), '増えた runtime 依存').toEqual([]);
	});

	test(`package.json の devDependencies(${PACKAGE_DEV_DEPENDENCIES.length})に追加が無い`, () => {
		const pkg = JSON.parse(readText('package.json')) as { devDependencies?: Record<string, string> };
		expect(added(Object.keys(pkg.devDependencies ?? {}), PACKAGE_DEV_DEPENDENCIES), '増えた dev 依存').toEqual([]);
	});

	test(`Cargo.toml の [dependencies](${CARGO_DEPENDENCIES.length})に追加が無い(serde_json の feature 追加は鍵の集合を変えない)`, () => {
		expect(added(cargoDependencyNames(), CARGO_DEPENDENCIES), '増えた crate').toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-56-12 — 掴み手の不変
// ---------------------------------------------------------------------------

/** 再起案時点の `data-testid` の値(52 箇所・52 種=すべて一意)。 */
const DATA_TESTIDS = [
	// 要件74 第2段 2-5(2026-11-17 仮・契約21・棚卸し 9=承認済み (as)): 今の編集の撤去で消した掴み手を集合から外した=
	// edit-done・edit-source・external-change-banner・external-overwrite・external-reload・html-edit-surface・htmledit-structure-notice(新しい面の帯は external-conflict-banner ほか)。
	'external-removed-banner',
	'external-removed-close',
	'external-removed-save',
	'find-bar',
	'find-close',
	'find-count',
	'find-in-folder',
	'find-in-folder-close',
	'find-in-folder-exclude',
	'find-in-folder-group',
	'find-in-folder-group-count',
	'find-in-folder-group-path',
	'find-in-folder-hit',
	'find-in-folder-hit-line',
	'find-in-folder-hit-text',
	'find-in-folder-include',
	'find-in-folder-input',
	'find-in-folder-match-case',
	'find-in-folder-results',
	'find-in-folder-show-more',
	'find-in-folder-status',
	'find-in-folder-toggle-details',
	'find-in-folder-use-exclude-settings',
	'find-in-folder-use-regex',
	'find-in-folder-whole-word',
	'find-input',
	'find-next',
	'find-prev',
	'go-to-bar',
	'go-to-close',
	'go-to-go',
	'go-to-input',
	'go-to-message',
	'html-find-surface',
	// 要件92 第1段で改めた(2026-11-30 由谷承認・要件92 契約5・要件64 への波及): Recent Files の見出し行・目印・見出し・Clear・つかみ所
	// (recent-files-header / recent-files-marker / recent-files-title / recent-files-clear / recent-files-sash)はパネルの見出しと
	// つかみ所(`src/components/layout/Sidebar.svelte` の panel-header-<id> / panel-sash-<id>・Clear は +page.svelte の actions)へ移った。
	'recent-files',
	// 要件92 #890 で改めた(2026-12-06 由谷承認 (as)): 走査が `+page.svelte` も読むようになったので、第1段でページの actions へ移った Clear の
	// 掴み手(recent-files-clear)を集合に戻す。
	'recent-files-clear',
	'recent-files-empty',
	'recent-files-list',
	'recent-files-row',
	'recent-files-row-folder',
	'recent-files-row-name',
] as const;
// 要件74 第2段 2-5(2026-11-17 仮・棚卸し 9): 今の編集の掴み手 7 つ(edit-done・edit-source・external-change-banner・external-overwrite・
// external-reload・html-edit-surface・htmledit-structure-notice)を外したので 52 → 45。
// 要件92 第1段で改めた(2026-11-30 由谷承認): Recent Files の見出し行の 5 つを外したので 45 → 40。
const DATA_TESTID_OCCURRENCES = 40;

/**
 * 再起案時点の `aria-label` の値(39 箇所・29 種)。ソースに書かれたままの属性値
 * (`{式}` の補間を含む文字列と、式そのもの `{RECENT_FILES_TITLE}`)で固定する。
 */
const ARIA_LABELS = [
	'"3D model view ({fileName}). Drag to rotate, right-drag to pan, scroll to zoom"',
	'"Audio player ({fileName}). Space to play/pause, ←/→ to seek {COARSE_STEP_SECONDS} s, Shift+←/→ to seek {FINE_STEP_SECONDS} s"',
	'"Audio waveform (click to seek)"',
	'"Close"',
	'"Dismiss"',
	'"Find in document"',
	'"Find in folder"',
	'"Find in Folder"',
	'"Go to Parent Folder"',
	'"Go to path"',
	'"Go"',
	'"Mark Filter"',
	'"Marks"',
	'"Match Case"',
	'"Match Whole Word"',
	'"Next"',
	'"Playback Position"',
	'"Prev"',
	'"Reset Waveform Zoom"',
	// 要件92 第1段で改めた(2026-11-30 由谷承認): "Resize Recent Files"(区画のつかみ所)はパネルのつかみ所 "Resize {title}" へ移った。
	'"Resize Waveform"',
	'"Sources"',
	'"Toggle Search Details"',
	'"Use Exclude Settings"',
	'"Use Regular Expression"',
	'"Video player ({fileName}). Space to play/pause, ←/→ to step one frame, Shift+←/→ to step {LARGE_FRAME_STEP} frames"',
	'"Zoom In Waveform"',
	'"Zoom Out Waveform"',
	'{RECENT_FILES_TITLE}',
] as const;
// 要件92 第1段で改めた(2026-11-30 由谷承認): "Resize Recent Files" を外したので 39 → 38。
const ARIA_LABEL_OCCURRENCES = 38;

function allTestIdOccurrences(): string[] {
	return componentSources().flatMap(({ text }) =>
		[...text.matchAll(/data-testid="([^"]+)"/g)].map((m) => m[1]),
	);
}

function allAriaLabelOccurrences(): string[] {
	return componentSources().flatMap(({ text }) =>
		[...text.matchAll(/aria-label=("[^"]*"|\{[^}]*\})/g)].map((m) => m[1]),
	);
}

describe('AC-56-12 掴み手の不変(契約 6): data-testid と aria-label の値の集合が減っていない', () => {
	// 要件92 #890 で改めた(2026-12-06 由谷承認 (as)): 走査の対象の自己点検。`layout/` の部品と `+page.svelte` を読み、テストとフィクスチャは読まない。
	test('走査は src/components/ の下をフォルダごとたどり(layout/ を含む)、src/routes/+page.svelte も読む。テストと __fixtures__ は読まない', () => {
		const names = componentSources().map((s) => s.name);
		expect(names).toContain('Explorer.svelte');
		expect(names).toContain('layout/Sidebar.svelte');
		expect(names).toContain('routes/+page.svelte');
		const layoutComponents = readdirSync(resolve(REPO_ROOT, 'src/components/layout')).filter(
			(f) => f.endsWith('.svelte') && !/\.(test|spec)\./.test(f),
		);
		expect(layoutComponents.length).toBeGreaterThan(0);
		for (const f of layoutComponents) expect(names).toContain(`layout/${f}`);
		expect(names.filter((n) => /__fixtures__|\.(test|spec)\./.test(n))).toEqual([]);
		expect(names.filter((n) => !n.endsWith('.svelte'))).toEqual([]);
	});

	test(`data-testid: 再起案時点の ${DATA_TESTIDS.length} 種がすべて残っている`, () => {
		const present = new Set(allTestIdOccurrences());
		expect(DATA_TESTIDS.filter((id) => !present.has(id)), '消えた data-testid').toEqual([]);
	});

	test(`data-testid: 出現数は ${DATA_TESTID_OCCURRENCES} 箇所以上`, () => {
		expect(allTestIdOccurrences().length).toBeGreaterThanOrEqual(DATA_TESTID_OCCURRENCES);
	});

	test(`aria-label: 再起案時点の ${ARIA_LABELS.length} 種(ソースの属性値のまま)がすべて残っている`, () => {
		const present = new Set(allAriaLabelOccurrences());
		expect(ARIA_LABELS.filter((v) => !present.has(v)), '消えた・変わった aria-label').toEqual([]);
	});

	test(`aria-label: 出現数は ${ARIA_LABEL_OCCURRENCES} 箇所以上`, () => {
		expect(allAriaLabelOccurrences().length).toBeGreaterThanOrEqual(ARIA_LABEL_OCCURRENCES);
	});
});

// ---------------------------------------------------------------------------
// AC-56-13 — 文言の不変(新しいメニュー項目も英語)
// ---------------------------------------------------------------------------

/** 要件#51 の ui-language.acceptance と同じ範囲(全角空白・かな・漢字・全角記号)。 */
const CJK_PATTERN = /[　-〿぀-ヿ一-鿿＀-￯]/;

describe('AC-56-13 文言の不変(契約 6): menu.rs の文字列リテラル(新しいメニュー項目のラベルを含む)に CJK が無い', () => {
	test('menu.rs のコード行の文字列リテラルに CJK 文字が 1 つも無い', () => {
		const code = stripRustLineComments(readText('src-tauri/src/menu.rs'));
		const literals = [...code.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
		expect(literals.length, 'menu.rs に文字列リテラルがあること').toBeGreaterThan(0);
		expect(literals.filter((s) => CJK_PATTERN.test(s)), 'CJK を含むリテラル').toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-56-14 — iframe まわりの不変
// ---------------------------------------------------------------------------

const HTML_VIEWER_SVELTE_SHA = '7e33f1e2c5430e87f19ed91a12797d0756136f76f1249405312d2216577483d1';
// 要件#88(2026-11-26・オーケストレーターの決定=req-88.md と req-56.md に記帳)で buildSrcdoc に 4 つ目の引数 links(リンクの差し込み・省くと今までどおり)を足したため、
// html-viewer.ts の固定値をその確定後の内容に更新(HtmlViewer.svelte は無改変のまま)
// #870 で改めた(2026-12-01 由谷指示): <base href> を appUriToUrl を通してから作る(文書のフォルダ名の # ? % で切れない)ため、再び更新
const HTML_VIEWER_TS_SHA = 'de1c0b9adc46fd39572d061c5d064221827d926c9fcfc6141958cc0c2b1f6f87';

describe('AC-56-14 iframe まわりの不変(契約 6): HtmlViewer.svelte と html-viewer.ts の SHA-256', () => {
	test('src/components/HtmlViewer.svelte は再起案時点から不変', () => {
		expect(sha256('src/components/HtmlViewer.svelte')).toBe(HTML_VIEWER_SVELTE_SHA);
	});

	test('src/lib/html-viewer.ts は再起案時点から不変', () => {
		expect(sha256('src/lib/html-viewer.ts')).toBe(HTML_VIEWER_TS_SHA);
	});
});

// ---------------------------------------------------------------------------
// AC-56-15 — tauri.conf.json と窓の生成の不変(Overlay は要件92 追補a で採用)
// ---------------------------------------------------------------------------

// 要件92 第2段で改めた(2026-11-30 由谷承認): OS のタブをやめた(要件92 契約17 の 1)ので `tabbingIdentifier` は無い。4 項目 → 3 項目。
// 要件92 追補a で改めた(2026-12-01 由谷承認): タイトルバーを Overlay にする(要件92 追補a 契約1。要件56 契約4 の「標準のまま」を
// 置き換える)。`titleBarStyle: "Overlay"`・`hiddenTitle: true` の 2 項目を足して 5 項目。`trafficLightPosition` は使わない。
const WINDOW0_BEFORE = {
	title: 'vellis',
	width: 1280,
	height: 800,
	titleBarStyle: 'Overlay',
	hiddenTitle: true,
} as const;

const CSP_BEFORE =
	"default-src 'self' tauri: customprotocol: asset:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: vellis-asset: asset: http://asset.localhost tauri: customprotocol:; font-src 'self' data:; media-src 'self' vellis-asset: asset: http://asset.localhost; frame-src 'self' vellis-asset:; connect-src 'self' ipc: http://ipc.localhost vellis-asset: asset: http://asset.localhost tauri: customprotocol:; object-src 'none'; base-uri 'self' vellis-asset:; frame-ancestors 'none'";

/** 製品の窓を作る 2 箇所(契約 4。`print.rs` は印刷用・`self_check` は自己点検用で対象外)。 */
const WINDOW_CREATION_SITES = ['src-tauri/src/ipc/handler.rs', 'src-tauri/src/commands/window.rs'] as const;

type TauriConf = {
	app: { windows: Array<Record<string, unknown>>; security: { csp: string } };
};

function tauriConf(): TauriConf {
	return JSON.parse(readText('src-tauri/tauri.conf.json')) as TauriConf;
}

describe('AC-56-15 tauri.conf.json の不変(契約 4・6): windows[0] は 5 項目だけ(要件92 追補a で Overlay)・CSP 不変・窓の生成 2 箇所は Overlay', () => {
	test('app.windows は 1 つのまま', () => {
		expect(tauriConf().app.windows.length).toBe(1);
	});

	// 要件92 追補a で改めた(2026-12-01 由谷承認): titleBarStyle / hiddenTitle を足した 5 項目。trafficLightPosition の追加はなし。
	test('app.windows[0] は title / width / height / titleBarStyle / hiddenTitle の 5 項目だけで値も同じ(要件92 追補a 契約1。trafficLightPosition の追加なし・tabbingIdentifier は無い)', () => {
		expect(tauriConf().app.windows[0]).toEqual(WINDOW0_BEFORE);
	});

	test('app.security.csp は不変(style-src は self + unsafe-inline のまま=<style> の注入に新しい許可は要らない)', () => {
		expect(tauriConf().app.security.csp).toBe(CSP_BEFORE);
		expect(CSP_BEFORE).toContain("style-src 'self' 'unsafe-inline'");
	});

	// 要件92 追補a で改めた(2026-12-01 由谷承認): 文書の窓の生成 2 箇所は Overlay(詳細は src-tauri/tests/acceptance_req92c.rs)。
	// 印刷窓(print.rs)は今のまま(要件38)。
	for (const site of WINDOW_CREATION_SITES) {
		test(`${site} のコード行に title_bar_style( がある(要件92 追補a 契約1: 文書の窓は Overlay)`, () => {
			const code = stripRustLineComments(readText(site));
			expect(code.includes('WebviewWindowBuilder::new('), `${site} は窓を作る箇所であること`).toBe(true);
			expect(code.includes('title_bar_style(')).toBe(true);
			expect(code.includes('TitleBarStyle::Overlay')).toBe(true);
		});
	}

	test('src-tauri/src/print.rs(印刷窓=要件38)のコード行に title_bar_style( が無い(今のまま)', () => {
		const code = stripRustLineComments(readText('src-tauri/src/print.rs'));
		expect(code.includes('WebviewWindowBuilder::new('), '印刷窓を作る箇所であること').toBe(true);
		expect(code.includes('title_bar_style(')).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-56-16 — print.css の不変
// ---------------------------------------------------------------------------

const PRINT_CSS_SHA = 'c966daeb86dd45fc5f090de6b1201cc8108b07200ec5842d5752f994abe72088';

describe('AC-56-16 print.css の不変(契約 6・判断 (p)): SHA-256 と var(--) 参照 0 件', () => {
	test('src/styles/print.css は再起案時点から不変', () => {
		expect(sha256('src/styles/print.css')).toBe(PRINT_CSS_SHA);
	});

	test('print.css は var(-- を 1 件も参照しない(印刷はトークンの影響を受けない)', () => {
		expect(readText('src/styles/print.css').match(/var\(--/g) ?? []).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-56-17 — src/markdown/** の不変
// ---------------------------------------------------------------------------

/** `find src/markdown -type f | sort | xargs shasum -a 256`(2026-11-02)。renderer.ts は別扱い。 */
const MARKDOWN_TREE_SHA: Record<string, string> = {
	'src/markdown/alert.acceptance.test.ts': '2870f094d41f1e431ddefeae2ef026e87bf30759638c622a8ea12475ea4db714',
	// 要件74 第1段(2026-11-16・由谷承認): 依存の一覧に CodeMirror の 6 つを足したため、この 2 本の固定値を更新(契約22・棚卸し 1・2)。
	// 要件74 第2段 2-1(2026-11-17・仮の前提): 依存の一覧に ProseMirror の 9 つを足したため、この 2 本の固定値を更新(第1段と同じ承認の形)。
	// 要件74 第2段 2-5(2026-11-17 仮・契約21・棚卸し 2=承認済み (as)): 今の編集の撤去で src/markdown/edit.ts と
	// edit*.acceptance.test.ts(6 本)・code-edit.acceptance.test.ts を消したので、固定の表から外した。
	'src/markdown/footnote.acceptance.test.ts': '9d61e214a6aa41f5cd4afc9d15074f33d40c2730591c95d772573b13889e6fb5',
	'src/markdown/plugins/alert.ts': '7a1bc0bdc231df0857d063fa6059dcfcb9caca73907753ca84b0c2d6d1a4d67f',
	'src/markdown/plugins/code-attrs.ts': '195b84c41d4608fc4330a84b5e62d5d24b0a6dc83f19db8368216d4eeb582542',
	'src/markdown/plugins/fence-langs.ts': '06d615222e9312d2bc9380e5327ff85c5b893aaeb683a17bde1a9de1b8547b2c',
	'src/markdown/plugins/footnote-ids.ts': 'c9be25559ed8abc60de4bd9a16999b9a8bf1f464ca17f44b4aa314eb7051d11f',
	'src/markdown/plugins/mermaid.test.ts': 'ffb95db9f6472f77a9f4998df3dd5d430f9f51a9200d8b688d29841f47875bc3',
	'src/markdown/plugins/mermaid.ts': '4b5677a2b346e0bb554bffc08b144ed5d5edf7903190d83a63962e32e84da747',
	'src/markdown/plugins/rewrite-uri.test.ts': 'd1eb10c22653bf323c4ec3c9dcee8b610e3e332a3c6ff12fc0f92854396e42a8',
	'src/markdown/plugins/rewrite-uri.ts': '3a304d7c6f6a216129f7a0c53496d36838e54b884d0a16d454c2f306af8a62f1',
	'src/markdown/plugins/source-map.test.ts': '2fb082dc7572732bbec01ff4b1fdb0cecce99d784699a58cf62c687862d7d52f',
	'src/markdown/plugins/source-map.ts': 'd540ff0fc26fc5dece3a631afe11b0046144077013df94d20d1763a774deb96b',
	'src/markdown/renderer.test.ts': '22eea1caac41ae3dec921b388d5f2e36e4193f032f6397815c1c2707c5f1d4c7',
	'src/markdown/sample.test.ts': 'b82a1da869fe58e6c527d847a4123f8ca76117693a5d2a828cb439cbad816726',
	'src/markdown/sanitize-schema.no-et.test.ts': '5423e902935b765d74fd61617f052e917d646b35bfecce653ec6bb5988cebc0c',
	'src/markdown/sanitize-schema.test.ts': '26b6f09720fa75a0af63a2c8c3809a83da835891f7098bad05796b3986f5d325',
	'src/markdown/sanitize-schema.ts': '81af988ca8a9a39fd04cd8dc89381380f6e1d9e23f4c1f5901b3b638c49551c6',
	'src/markdown/selection.acceptance.test.ts': '15b734182ef273fa8710675c8df832250c5dfff87aa6af409cdfe9fed0dcbed2',
	'src/markdown/selection.test.ts': 'ad7ae215ed699891c790abf576d7095fbe360703fc231ba6c7edbc05404cbea4',
	'src/markdown/selection.ts': '8ee2fb364ac2f1bceb1102dcd3c370f30b449b6d0b30e5515f0d54186c2f2a03',
	'src/markdown/source-index.test.ts': '78a48c9b66aae61b8ccf5395aad2825ede9f8db88a6b475d39f81d4ce81fd181',
	'src/markdown/source-index.ts': '38e88b46bdc617d55583c8e5d6d83c40bc083c4ebf57bc66d278ba43f99b6a01',
	'src/markdown/types.ts': '2e2a1ac44fba6a987447775954ec38886b363e9c435b9254d185088c9e992892',
};
const RENDERER_PATH = 'src/markdown/renderer.ts';
/** renderer.ts の export 名(`export (async )?function|interface|type|const|class|enum <name>`)。 */
const RENDERER_EXPORTS_BEFORE = ['RenderResult', 'render'] as const;

describe('AC-56-17 src/markdown/** の不変(契約 6): renderer.ts 以外のファイル集合と SHA-256・renderer.ts の export', () => {
	test('src/markdown/** のファイル集合は再起案時点と同じ(renderer.ts を含めて増減なし)', () => {
		const files = listFilesRecursive('src/markdown');
		expect(files).toEqual([...Object.keys(MARKDOWN_TREE_SHA), RENDERER_PATH].sort());
	});

	test('renderer.ts 以外のすべてのファイルの SHA-256 が再起案時点から不変', () => {
		const changed = Object.entries(MARKDOWN_TREE_SHA)
			.filter(([rel, sha]) => sha256(rel) !== sha)
			.map(([rel]) => rel);
		expect(changed, '変わったファイル').toEqual([]);
	});

	test('renderer.ts の export の集合が減っていない(render / RenderResult)', () => {
		const src = readText(RENDERER_PATH);
		const names = new Set(
			[...src.matchAll(/^export\s+(?:async\s+)?(?:function|interface|type|const|let|class|enum)\s+([A-Za-z_$][\w$]*)/gm)].map(
				(m) => m[1],
			),
		);
		expect(RENDERER_EXPORTS_BEFORE.filter((n) => !names.has(n)), '消えた export').toEqual([]);
	});
});
