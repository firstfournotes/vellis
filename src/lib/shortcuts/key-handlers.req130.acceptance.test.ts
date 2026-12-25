/**
 * 要件130 の受け入れテスト — 画面の中のキーの表と、キーを処理する側の対応(ソースの走査。unit プロジェクト)
 * (docs/requirements/req-130.md 契約3 の 3・契約4 / AC-130-4・AC-130-7)
 *
 * ## 何を守るか
 * 1. **処理にあって表に無いキーが無い**: `src/` の .ts・.svelte をすべて走査し、キーの字面(`'Escape'`・`event.key === 'k'`・
 *    `key: 'Mod-/'`・keymap の `Enter:`・`keyCode === 229` など)を数える。字面を書いてよいのは下の `HANDLERS` に理由つきで
 *    書いた所だけで、**数まで一致** しなければ赤。表に載せるキーの処理は `$lib/shortcuts` を通すので、字面は残らない
 *    → keydown の処理を新しく足すと(新しいファイルでも、今あるファイルの中でも)、表に載せて `$lib/shortcuts` を使うか、
 *      ここに理由を書くかのどちらかになる
 * 2. **表にあるキーの処理がある**: 表のどの行の id も、`src/lib/shortcuts/` の外の製品のコードから参照されている
 * 3. CodeMirror・ProseMirror の keymap は、組み立てた値(`CODE_KEYMAP`・`MARKDOWN_KEYMAP`)でも確かめる
 * キーを押したときの動きそのものは、今ある部品ごとのテスト(Dashboard・AudioViewer・VideoViewer・FindBar・TerminalView・CodeEditor ほか)が
 * 本物の keydown で見ている。表に寄せる直しでは、それらを変えずに緑のままにする。
 *
 * ## 判断の記録(test-writer 2026-12-22)— 表に載せない(字面のまま残す)もの
 * 一覧は「ここではこのキーが使える」を探すためのものなので、Mac のどのアプリでも同じ決まりの動きは載せない。理由は 7 種類(`REASONS`)。
 * - `cancel`= メニュー・ダイアログ・シート・ドラッグを Escape で閉じる / やめる
 * - `field`= 1 行の入力欄の Return(決める)と Escape(やめる)
 * - `press`= ボタンやタブの役の要素を Return / Space で押す・ダイアログの中を Tab で回る・開いたメニューの中を矢印で動く
 * - `editing`= 文字の編集の標準の動き(カーソルの移動・選択・削除・改行)
 * - `menu`= メニューの項目のショートカットを、面が先に受けているだけ(一覧にはメニューの組で載る)
 * - `ime`= 変換中の鍵の見分け
 * - `legacy`= 配布版では描かない部品(要件84 の今の AI 連携)
 * - `helper`= 表で照合したあとの、向きの計算
 *
 * ## 赤の源
 * `src/lib/shortcuts/index.ts` が無いので import で赤(未実装)。できた後も、Dashboard・FindBar・TerminalView・VideoViewer(video-frame)・
 * AudioViewer・+page.svelte(Control + Tab)などが字面のままなら赤。
 */
import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { IN_APP_SHORTCUTS, formatKeys } from '$lib/shortcuts';
import { mediaShortcutGroups } from '$lib/media-shortcuts';
import { CODE_KEYMAP } from '../../editor/code-keymap';
import { MARKDOWN_KEYMAP } from '../../editor/markdown-keymap';

const SRC = resolve(__dirname, '../..');

// ---------------------------------------------------------------------------
// キーを処理しているファイルの一覧
// ---------------------------------------------------------------------------

const REASONS = {
	cancel: 'メニュー・ダイアログ・シート・ドラッグを Escape で閉じる(やめる)',
	field: '1 行の入力欄の Return(決める)と Escape(やめる)',
	press: 'ボタンの役の要素を Return / Space で押す・開いたダイアログやメニューの中の移動',
	editing: '文字の編集の標準の動き(カーソルの移動・選択・削除・改行)',
	menu: 'メニューの項目のショートカットを面が先に受けている(一覧にはメニューの組で載る)',
	ime: '変換(IME)中の鍵の見分け',
	legacy: '配布版では描かない部品(要件84)',
	helper: '表で照合したあとの、向きの計算',
} as const;

interface Handler {
	/** 表のキーを `$lib/shortcuts` で照合しているファイル。 */
	table?: true;
	/** 残してよい字面と、その数。書いていない字面・違う数は赤。 */
	literals?: Record<string, number>;
	/** 残っていてもよい(無くてもよい)字面と、その数の上限。 */
	optional?: Record<string, number>;
	/** 字面を残す理由(literals か optional があれば必ず)。 */
	why?: (keyof typeof REASONS)[];
}

const HANDLERS: Record<string, Handler> = {
	// --- 表のキーを処理する ---
	'routes/+page.svelte': { table: true, literals: { Escape: 1 }, why: ['field'] }, // Go to バーを閉じる
	'components/Dashboard.svelte': { table: true },
	'components/RemoteFolderSheet.svelte': { table: true, literals: { Escape: 1, Enter: 1 }, why: ['cancel', 'field'] },
	'components/FindBar.svelte': { table: true },
	'components/Viewer.svelte': { table: true },
	'components/WebTabView.svelte': { table: true, literals: { Enter: 1, Escape: 1 }, why: ['field'] }, // URL の欄
	'components/TerminalView.svelte': { table: true, literals: { '/^Arrow(Left|Right|Up|Down)$/.test(': 1 }, why: ['menu'] }, // Focus Group Left ほか
	'components/AudioViewer.svelte': { table: true },
	'lib/video-frame.ts': { table: true },
	'lib/playback-speed.ts': {
		table: true,
		literals: { ArrowDown: 1, ArrowUp: 1, Home: 1, End: 1, Escape: 1, Tab: 1 }, // 速度のメニューの中
		optional: { '>': 1, '<': 1 }, // Shift + . / Shift + , が打つ字。配列によらず字で見る(要件100 契約3)
		why: ['press', 'cancel'],
	},
	'editor/code-keymap.ts': {
		table: true,
		literals: {
			Enter: 1, ArrowLeft: 1, ArrowRight: 1, ArrowUp: 1, ArrowDown: 1, Home: 1, End: 1, PageUp: 1, PageDown: 1, Backspace: 1, Delete: 1, Escape: 1,
			'Mod-z': 1, 'Mod-Shift-z': 1, 'Mod-a': 1, 'Alt-ArrowLeft': 1, 'Alt-ArrowRight': 1, 'Mod-ArrowLeft': 1, 'Mod-ArrowRight': 1,
			'Mod-ArrowUp': 1, 'Mod-ArrowDown': 1, 'Alt-Backspace': 1, 'Alt-Delete': 1, 'Mod-Backspace': 1,
		},
		why: ['editing', 'menu'],
	},
	'editor/markdown-keymap.ts': {
		table: true,
		literals: { 'Enter:': 1, 'Backspace:': 1, 'Delete:': 1, 'Mod-z': 1, 'Shift-Mod-z': 1 },
		why: ['editing', 'menu'],
	},
	'editor/node-views/index.ts': {
		table: true,
		literals: { ArrowUp: 3, ArrowDown: 3, ArrowLeft: 2, ArrowRight: 2, Backspace: 1, Enter: 1, 'Mod-z': 2, 'Mod-Shift-z': 2 },
		why: ['editing', 'menu', 'field'],
	},

	// --- 表のキーを、ほかのファイルの関数で照合する ---
	'components/VideoViewer.svelte': {}, // frameKeyAction(video-frame)・playbackSpeedKeyAction(playback-speed)

	// --- 表に載せない ---
	'components/BranchesView.svelte': { literals: { Escape: 1 }, why: ['cancel'] },
	'components/CodeEditor.svelte': { literals: { 'Mod-z': 1, 'Mod-Shift-z': 1 }, why: ['menu'] },
	'components/ContextMenu.svelte': { literals: { Escape: 1 }, why: ['cancel'] },
	'components/DiffView.svelte': { literals: { Escape: 1 }, why: ['legacy', 'cancel'] },
	'components/EditorDiffView.svelte': { literals: { Escape: 1 }, why: ['cancel'] },
	'components/ExplorerUploadDialog.svelte': { literals: { Escape: 1, Tab: 1 }, why: ['cancel', 'press'] },
	'components/GoToBar.svelte': { literals: { Enter: 1, Escape: 1 }, why: ['field'] },
	'components/InstructionDialog.svelte': { literals: { Enter: 1, Escape: 1 }, why: ['legacy', 'cancel'] },
	// 絞り込みの欄の Escape(契約2 の 6)。Tab・矢印は WebView の標準の動き
	'components/KeyboardShortcutsView.svelte': { optional: { Escape: 1 }, why: ['field'] },
	'components/MarkdownEditor.svelte': {
		literals: { Enter: 1, Escape: 3, b: 1, i: 1, 'Mod-z': 2, 'Shift-Mod-z': 2 },
		why: ['field', 'cancel', 'menu'],
	},
	'components/RawSourceEditor.svelte': { literals: { 'Mod-z': 1, 'Mod-Shift-z': 1 }, why: ['menu'] },
	// main の取り込みで改めた(2026-12-24・仕様の変更に合わせる。根拠= req-111.md 契約1・7): AgentSessionsPanel(Enter 1・Escape 2)と TmuxPanel
	// (Enter 2・Escape 3)が 1 つの部品になった。残るのは改名の欄の Enter・Escape と、メニューを閉じる Escape(新しい名前の欄は無くなった)
	'components/SessionsPanel.svelte': { literals: { Enter: 1, Escape: 2 }, why: ['field', 'cancel'] },
	'components/agents/AgentsWindowView.svelte': { literals: { Escape: 1, Enter: 1, ' ': 1 }, why: ['cancel', 'press'] }, // 開閉の印(要件122 契約5)
	'components/agents/MachinesSheet.svelte': { literals: { Escape: 1, Enter: 1 }, why: ['cancel', 'field'] },
	'components/layout/MainArea.svelte': { literals: { Escape: 1 }, why: ['cancel'] },
	'components/layout/Sidebar.svelte': { literals: { Enter: 1, ' ': 1, Escape: 1 }, why: ['press', 'cancel'] },
	'components/layout/TabStrip.svelte': { literals: { Enter: 1, ' ': 1 }, why: ['press'] },
	'editor/alert-visibility-plugin.ts': {
		literals: { Enter: 1, ' ': 1, Backspace: 1, Delete: 1, ArrowRight: 1, ArrowDown: 1, ArrowLeft: 1, ArrowUp: 1 },
		why: ['press', 'editing'],
	},
	'editor/front-matter-guard.ts': { literals: { Backspace: 3, Delete: 1 }, why: ['editing'] },
	'editor/gap-cursor.ts': { literals: { ArrowUp: 1, ArrowDown: 1, Process: 1, 'keyCode 229': 1 }, why: ['editing', 'ime'] },
	'lib/agents/agent-rename-input.svelte.ts': { literals: { Enter: 1, Escape: 1 }, why: ['field'] },
	'lib/alert-dom.ts': { literals: { Enter: 1, ' ': 1 }, why: ['press'] },
	'lib/dashboard.ts': { literals: { ArrowLeft: 2, ArrowRight: 2, ArrowUp: 3, ArrowDown: 3 }, why: ['helper'] },
	'lib/ime-key.ts': { literals: { 'keyCode 229': 1 }, why: ['ime'] }, // 変換中の鍵の共有の判定 isImeKey(#1034)
	'lib/layout/tab-menu.ts': { literals: { ArrowLeft: 1, ArrowRight: 1, ArrowUp: 1, ArrowDown: 1 }, why: ['menu'] }, // Focus Group Left ほか(#911)
	'lib/terminal.ts': { literals: { Meta: 1 }, why: ['ime'] },
	'stores/drag.svelte.ts': { literals: { Escape: 1 }, why: ['cancel'] },
};

// ---------------------------------------------------------------------------
// 走査の仕掛け
// ---------------------------------------------------------------------------

const NAMED =
	'Escape|Esc|Enter|Return|Tab|Backspace|Delete|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Meta|Process|Spacebar|F\\d{1,2}';

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** ソースの中のキーの字面 → 数。 */
function keyLiterals(source: string): Record<string, number> {
	const src = withoutComments(source);
	const found: Record<string, number> = {};
	const add = (literal: string) => (found[literal] = (found[literal] ?? 0) + 1);
	// 名前のあるキー(比較・case・配列・Set のどこでも)
	for (const m of src.matchAll(new RegExp(`(['"\`])(${NAMED})\\1`, 'g'))) add(m[2]!);
	// 1 文字のキーとの比較(event.key === 'k'・key === 'f'・' ' !== e.key・case 'k': は switch (….key) の中)
	for (const m of src.matchAll(/(?:\bkey|\bk|\bcode)(?:\.toLowerCase\(\))?\s*[!=]==?\s*(['"`])(.)\1/g)) add(m[2]!);
	for (const m of src.matchAll(/(['"`])(.)\1\s*[!=]==?\s*\w+\.(?:key|code)\b/g)) add(m[2]!);
	for (const m of src.matchAll(/switch\s*\([^)]*\bkey\b[^{]*\{/g)) {
		const body = src.slice(m.index, src.indexOf('\n\t}', m.index));
		for (const c of body.matchAll(/case\s+(['"`])(.)\1\s*:/g)) add(c[2]!);
	}
	// KeyboardEvent.code('KeyK'・'Digit1' …)
	for (const m of src.matchAll(/(['"`])((?:Key[A-Z]|Digit\d|Numpad\w+|Bracket(?:Left|Right)|Backslash))\1/g)) add(m[2]!);
	// ふつうの言葉でもある code の名前(Period など)は、code との比較のときだけ
	for (const m of src.matchAll(/\bcode\s*[!=]==?\s*(['"`])(Slash|Minus|Equal|Period|Comma)\1/g)) add(m[2]!);
	// keymap の綴り('Mod-/'・'Shift-Tab')と、keymap のオブジェクトの名前(Enter: …)
	for (const m of src.matchAll(/(['"`])((?:(?:Mod|Cmd|Command|Ctrl|Control|Alt|Shift|Meta)-)+[^\s'"`]+)\1/g)) add(m[2]!);
	for (const m of src.matchAll(new RegExp(`^[\\t ]*(${NAMED})\\s*:`, 'gm'))) add(`${m[1]}:`);
	// 正規表現での照合と keyCode
	for (const m of src.matchAll(/\/[^/\n]*(?:Arrow|Enter|Escape)[^/\n]*\/\.test\(/g)) add(m[0]);
	for (const m of src.matchAll(/keyCode\s*[!=]==?\s*(\d+)/g)) add(`keyCode ${m[1]}`);
	return found;
}

/** キーの出来事を受ける口があるか(字面が無くても、ここに載っていないファイルなら赤)。 */
const HANDLES_KEYS =
	/\bonkey(?:down|up|press)(?:capture)?\s*=|addEventListener\(\s*['"`]key|\bhandleKeyDown\b|\bkeydown\s*[:(]|\bkeymap\.of\(|\bkeymap\(|attachCustomKeyEventHandler\(|\bKeyboardEvent\b|\bKeyBinding\b/;

/** 製品のソース(テスト・足場と、表そのものを除く)。[src からの相対パス, 中身]。 */
function productSources(): [string, string][] {
	const out: [string, string][] = [];
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) {
				if (!/^__\w+__$/.test(name)) walk(path);
				continue;
			}
			if (!/\.(ts|js|svelte)$/.test(name) || /\.(test|spec|testkit)\./.test(name)) continue;
			out.push([relative(SRC, path), readFileSync(path, 'utf-8')]);
		}
	};
	walk(SRC);
	return out;
}
const inTable = (rel: string) => rel.startsWith('lib/shortcuts/') || rel.startsWith('lib/shortcuts.');
const USES_TABLE = /from\s*['"](?:\$lib|\.{1,2}(?:\/[\w.-]+)*)\/shortcuts(?:\/[\w.-]+)?['"]/;

describe('走査の仕掛けの自己点検', () => {
	test('比較・case・Set・keymap・keyCode・正規表現の字面を数え、コメントと表示の文字は数えない', () => {
		expect(
			keyLiterals(`
				// if (e.key === 'Escape') 古い
				const label = 'Press Escape to close';
				if (e.key === 'Escape' || 'k' === e.key) close();
				const key = e.key.toLowerCase(); if (key !== 'g') return;
				const ARROWS = new Set(['ArrowUp', 'ArrowDown']);
				keymap.of([{ key: 'Mod-/', run }, { key: "Shift-Tab", run }]);
				if (e.keyCode === 229 || e.code === 'KeyJ' || e.code === 'Slash') return;
				const period = part === 'Period' ? '.' : part;
				if (/^Arrow(Up|Down)$/.test(e.key)) return;
				Enter: chain(a, b),
			`),
		).toEqual({
			Escape: 1, k: 1, g: 1, ArrowUp: 1, ArrowDown: 1, 'Mod-/': 1, 'Shift-Tab': 1, 'keyCode 229': 1, KeyJ: 1, Slash: 1, '/^Arrow(Up|Down)$/.test(': 1, 'Enter:': 1,
		});
		expect(keyLiterals("switch (event.key) {\n\t\tcase 'j':\n\t\t\treturn 1;\n\t}")).toEqual({ j: 1 });
	});

	test('キーを受ける口を見つける', () => {
		for (const src of ['<div onkeydown={f}>', '<svelte:window onkeydowncapture={f} />', "window.addEventListener('keydown', f)", 'keymap.of([])', 'props: { handleKeyDown(v, e) {} }']) {
			expect(HANDLES_KEYS.test(src), src).toBe(true);
		}
		expect(HANDLES_KEYS.test('<button onclick={f}>')).toBe(false);
	});

	test('例外には理由がある', () => {
		for (const [file, handler] of Object.entries(HANDLERS)) {
			if (handler.literals || handler.optional) expect(handler.why?.length ?? 0, file).toBeGreaterThan(0);
			for (const reason of handler.why ?? []) expect(REASONS[reason], file).toBeTruthy();
		}
	});
});

describe('AC-130-4: 処理にあって表に無いキーが無い', () => {
	const sources = productSources().filter(([rel]) => !inTable(rel));

	test('走査の対象が読めている', () => {
		expect(sources.length).toBeGreaterThan(150);
	});

	test('キーを処理するファイルは、どれも HANDLERS にある(新しい keydown の処理は、表に載せるか理由を書く)', () => {
		const handling = sources.filter(([, src]) => HANDLES_KEYS.test(withoutComments(src)) || Object.keys(keyLiterals(src)).length > 0).map(([rel]) => rel);
		expect(handling.filter((rel) => !HANDLERS[rel])).toEqual([]);
	});

	test('HANDLERS のファイルは、どれも実在する(古い項目が残っていない)', () => {
		const known = new Set(sources.map(([rel]) => rel));
		expect(Object.keys(HANDLERS).filter((rel) => !known.has(rel))).toEqual([]);
	});

	test.each(Object.entries(HANDLERS))('%s: キーの字面は、理由を書いた分だけ(ほかは $lib/shortcuts で照合する)', (rel, handler) => {
		const src = sources.find(([name]) => name === rel)?.[1];
		expect(src, `${rel} がある`).toBeDefined();
		const found = keyLiterals(src!);
		for (const [literal, most] of Object.entries(handler.optional ?? {})) {
			expect(found[literal] ?? 0, literal).toBeLessThanOrEqual(most);
			delete found[literal];
		}
		expect(found, '表に載せて $lib/shortcuts を使うか、理由を付けて HANDLERS に書く').toEqual(handler.literals ?? {});
	});

	test.each(Object.entries(HANDLERS).filter(([, h]) => h.table).map(([rel]) => rel))('%s は $lib/shortcuts を使う', (rel) => {
		const src = sources.find(([name]) => name === rel)?.[1] ?? '';
		expect(USES_TABLE.test(withoutComments(src)), `${rel} が $lib/shortcuts を import する`).toBe(true);
	});
});

describe('AC-130-4: 表にあるキーの処理がある', () => {
	const isKey = (accelerator: string) => !/scroll|click|drag/i.test(accelerator);

	test('表のどの行の id も、キーを処理するファイルから参照されている', () => {
		const code = productSources()
			.filter(([rel]) => !inTable(rel) && HANDLERS[rel]?.table)
			.map(([, src]) => withoutComments(src))
			.join('\n');
		const unused = IN_APP_SHORTCUTS.flatMap((g) => g.rows)
			.filter((row) => row.keys.every(isKey))
			.map((row) => row.id)
			.filter((id) => !["'", '"', '`'].some((q) => code.includes(`${q}${id}${q}`)));
		expect(unused, '処理から参照されていない行').toEqual([]);
	});

	/** keymap の綴り('Mod-Shift-z')→ 一覧の書き方。`shift` の付いた割り当ては Shift を足した組も。 */
	function shown(name: string): string {
		const parts = name.split(/-(?!$)/);
		const key = parts.pop()!;
		return formatKeys([...parts.map((p) => ({ mod: 'CmdOrCtrl', ctrl: 'Control', alt: 'Alt', shift: 'Shift' })[p.toLowerCase()] ?? p), key].join('+'));
	}
	const codeKeys = () => CODE_KEYMAP.flatMap((b) => [shown(b.key!), ...(b.shift ? [shown(`Shift-${b.key}`)] : [])]);
	const markdownKeys = () => Object.keys(MARKDOWN_KEYMAP).map(shown);
	const editorKeys = () => IN_APP_SHORTCUTS.find((g) => g.title === 'Editor')!.rows.flatMap((r) => r.keys.map(formatKeys));

	test('Editor の組のキーは、コードの面か Markdown の面の割り当てにある(Control + Return は code block の中=node-views)', () => {
		const have = new Set([...codeKeys(), ...markdownKeys(), 'Control + Return']);
		expect(editorKeys().filter((k) => !have.has(k))).toEqual([]);
	});

	test('コードの面・Markdown の面の割り当ては、Editor の組・メニューの項目・編集の標準の動きのどれか', () => {
		const MENU = ['Command + Z', 'Shift + Command + Z', 'Command + A']; // Undo・Redo・Select All
		const arrows = ['←', '→', '↑', '↓'];
		const STANDARD = [
			'Return', 'Escape', 'Delete', 'Shift + Delete', 'Forward Delete', 'Option + Delete', 'Option + Forward Delete', 'Command + Delete',
			...['Home', 'End', 'Page Up', 'Page Down', ...arrows, 'Option + ←', 'Option + →', ...arrows.map((a) => `Command + ${a}`)],
			...['Home', 'End', 'Page Up', 'Page Down', ...arrows].map((k) => `Shift + ${k}`),
			...['Option + Shift + ←', 'Option + Shift + →', ...arrows.map((a) => `Shift + Command + ${a}`)],
		];
		const known = new Set([...editorKeys(), ...MENU, ...STANDARD]);
		expect([...codeKeys(), ...markdownKeys()].filter((k) => !known.has(k))).toEqual([]);
	});
});

describe('AC-130-4・契約3 の 3: プレーヤーの中の一覧(要件105)と Audio and Video の組は同じキー', () => {
	/** `Shift + ← / →` → `Shift + ←`・`Shift + →`(後ろの組に修飾が無ければ、前の修飾を引き継ぐ)。 */
	function expand(keys: string): string[] {
		const [first, ...rest] = keys.split(' / ');
		const prefix = first!.slice(0, first!.lastIndexOf(' + ') + 1 ? first!.lastIndexOf(' + ') + 3 : 0);
		return [first!, ...rest.map((k) => (k.includes(' + ') ? k : prefix + k))];
	}

	test('キーの集合が一致する(スクロールは除く)', () => {
		const player = new Set(
			(['video', 'audio'] as const).flatMap((kind) => mediaShortcutGroups(kind, { frameStepping: true })).flatMap((g) => g.rows).flatMap((r) => expand(r.keys)),
		);
		const listed = new Set(IN_APP_SHORTCUTS.find((g) => g.title === 'Audio and Video')!.rows.flatMap((r) => r.keys.map(formatKeys)));
		const keysOnly = (set: Set<string>) => [...set].filter((k) => !/scroll/i.test(k)).sort();
		expect(keysOnly(listed)).toEqual(keysOnly(player));
	});

	test('$lib/media-shortcuts は $lib/shortcuts の表から読む', () => {
		expect(USES_TABLE.test(withoutComments(readFileSync(resolve(SRC, 'lib/media-shortcuts.ts'), 'utf-8')))).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-130-7 — 安全と不変(契約4 の 1)。依存の集合は src-tauri/tests/acceptance_req130.rs
// ---------------------------------------------------------------------------

describe('AC-130-7: 足したコードに要件94 AC-94-12 の禁止の文字列が無い・何も書かない', () => {
	const FORBIDDEN = [
		'.claude', '.codex', '.credentials', 'oauth', 'api.anthropic.com', 'keychain', 'Keychain',
		'fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'indexedDB',
	];
	const added = () => productSources().filter(([rel]) => inTable(rel) || /shortcuts/i.test(rel));

	test('src/lib/shortcuts/・KeyboardShortcutsView.svelte・shortcuts-tab.ts がある', () => {
		const names = added().map(([rel]) => rel);
		expect(names).toContain('lib/shortcuts/index.ts');
		expect(names).toContain('components/KeyboardShortcutsView.svelte');
		expect(names).toContain('lib/layout/shortcuts-tab.ts');
	});

	test('禁止の文字列が無い', () => {
		for (const [rel, src] of added()) for (const needle of FORBIDDEN) expect(src, `${rel} must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
	});

	test('呼ぶ command は keyboard_shortcuts だけ(キーの変更・操作の実行をしない=契約2 の 4)', () => {
		for (const [rel, src] of added()) {
			const commands = [...withoutComments(src).matchAll(/invoke(?:<[^>]*(?:<[^>]*>)?[^>]*>)?\(\s*['"`](\w+)['"`]/g)].map((m) => m[1]);
			for (const command of commands) expect(command, rel).toBe('keyboard_shortcuts');
			expect(withoutComments(src), rel).not.toMatch(/\bemit(?:To)?\(/);
		}
	});
});
