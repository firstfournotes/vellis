/**
 * Issue #985 の受け入れテスト AC5(見張り)— src/ の .svelte の文字の欄は、どれも自動の大文字化と自動修正を切っている
 * (unit プロジェクト・ファイルを読む静的テスト。部品は描かない)。
 *
 * いきさつ: 要件74 の事後確認 (22)・#823・#985 と、文字の欄に `autocapitalize="off"`・`autocorrect="off"` を足す直しが 3 回続いた。
 * 新しい欄が増えたときに漏れないよう、.svelte のソースを走査して見張る。
 *
 * ## 受け入れ基準(オーケストレーターが決めたもの)とこのファイルの対応
 * - AC5: `src/` の下のすべての .svelte(テストのファイルは除く)を走査し、文字の欄=`<textarea>` と、`<input>` のうち type が無いもの・
 *   type が text / search / url / email / 式(`type={...}`)のもの、のどれもが属性 `autocapitalize="off"` と `autocorrect="off"` を持つ
 *   → describe「AC5」の「どの文字の欄も…」
 *   - 意図して外す欄は、許す一覧(ALLOWED: ファイル・欄を特定する鍵・理由)に書けば通す
 *   - (a) 走査で見つかった文字の欄の数が既知の最小数(16)以上 → 「(a)」の 2 件
 *   - (b) 許す一覧の各項目が実在しない欄を指していたら赤(古い項目の見張り)→ 「(b)」
 *   - (c) 理由が空の項目は赤 → 「(c)」
 *   - 走査の仕掛けそのものが正しく動くこと(複数行の属性・`{...}` の式・`=>`・`>` を含む式・<script>/<style>/コメントの中の `<input` を
 *     数えない・checkbox / range を数えない・(b)(c) の判定)→ describe「走査の仕掛けの自己点検」(合成のソースで確かめる)
 * - AC1〜AC4(7 欄の DOM)は src/components/issue985-autocapitalize.wiring.test.ts・AC6(実機)は tests/e2e/specs/issue985-gate.e2e.ts
 *
 * ## 直す前に赤になる理由
 * - 「どの文字の欄も…」: TerminalView の検索の欄・TmuxPanel の 2 欄・WebTabView の 2 欄・AgentsWindowView の 2 欄の計 7 つに
 *   autocapitalize と autocorrect が無い。赤の文言にファイル・行・欄の鍵・欠けている属性の一覧を出す
 * - (a)(b)(c)・自己点検は今も緑(見張りの仕掛けが空回りしていないことの確かめ)
 *
 * ## 推奨の解釈(判断の記録: test-writer 2026-12-10)
 * - 「テストのファイル」= ファイル名に `.test.` / `.spec.` を含む .svelte と、`__fixtures__` / `__tests__` / `__mocks__` の下の .svelte
 *   (テストだけが描く足場。製品の画面には出ない)
 * - 属性の値は静的な文字列の "off" だけを通す(`autocapitalize={'off'}` のような式・"none"・値の無い属性は通さない)。#823 の wiring と同じ
 *   「文字列の "off" で判定する」に合わせる。式で書く必要が出たら許す一覧ではなくこの判定を見直す(要件側の承認が要る)
 * - type の値が静的な文字列なら大文字小文字を区別せずに見る(HTML の type は大文字小文字を区別しない)。`type="{x}"` のように値の中に
 *   `{}` を含むものは式と同じ扱い(対象)。`{...rest}` の広げがある欄も対象(属性が静的に分からないので、明示の 2 属性を求める)
 * - password・number・tel などは AC の列挙に無いので対象外(type="password" は WebKit が自動の大文字化・修正をしない)
 * - 欄を特定する鍵: data-testid → id → aria-label → name → placeholder → class の順で、静的な値を持つ最初のものを `属性=値` で表す。
 *   どれも無ければ `#<そのファイルの中の文字の欄の番号(1 から)>`。許す一覧の項目は、その欄の鍵の候補のどれかと一致すれば当たる
 * - 文書の本文の編集面(MarkdownEditor の ProseMirror・CodeEditor の CodeMirror)は contenteditable で `<input>` / `<textarea>` ではないので
 *   走査の対象外(要件74 の事後確認 (22) で編集面は別に 2 属性を付けている= MarkdownEditor.gate24.wiring.test.ts)
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC_DIR = path.join(REPO_ROOT, 'src');

// ---------------------------------------------------------------------------
// 許す一覧(意図して 2 属性を付けない文字の欄)
// ---------------------------------------------------------------------------

interface AllowedField {
	/** リポジトリの根からの相対パス(/ 区切り)。例: 'src/components/Foo.svelte' */
	file: string;
	/** 欄を特定する鍵(`data-testid=foo`・`id=bar`・`aria-label=Baz`・`#3` など。上の「推奨の解釈」)。 */
	key: string;
	/** 外す理由(空は赤=(c))。 */
	reason: string;
}

/**
 * 2026-12-10 の時点で、意図して外す文字の欄は無い(空)。
 * contenteditable の文書の本文の編集面は <input> / <textarea> ではないので、ここに書かなくても走査の対象外。
 */
const ALLOWED: AllowedField[] = [];

/** (a) の既知の最小数: FindBar 2・GoToBar 1・MarkdownEditor 2・FindInFolder 3・InstructionDialog 1 と #985 の 7 つ。 */
const KNOWN_MINIMUM_PER_FILE: Record<string, number> = {
	'src/components/FindBar.svelte': 2,
	'src/components/GoToBar.svelte': 1,
	'src/components/MarkdownEditor.svelte': 2,
	'src/components/FindInFolder.svelte': 3,
	'src/components/InstructionDialog.svelte': 1,
	'src/components/TerminalView.svelte': 1,
	'src/components/WebTabView.svelte': 2,
	// 2026-12-13 取り込み: 要件98 ステージ2(契約11)で Machines のシートが MachinesSheet.svelte に切り出されたので置き場を替え、
	// 要件102 の Session Name の欄(AgentSessionsPanel.svelte)を足した
	'src/components/agents/MachinesSheet.svelte': 2,
	// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (f)・契約1・7): TmuxPanel.svelte(名前の欄と名前の
	// 変更の欄の 2)と AgentSessionsPanel.svelte(名前の欄の 1)は Sessions のパネル 1 つになり、新しいセッションの名前の欄は無くなった((f))。
	// SessionsPanel.svelte の既知の最小数は名前の変更の欄の 1 つ(行の Rename Session…=要件95 契約14・要件116。tmux のセッションの行と
	// 子の行で欄を分けるかは実装に任せるので、最小数は 1)。前= TmuxPanel 2・AgentSessionsPanel 1・合計 17・後= SessionsPanel 1・合計 15。
	// 要件111 ステージ2 で改めた(2026-12-20・期待を締める整理。根拠= req-111.md 判断の記録 ステージ1 の 21 の申し送り「名前を変える欄は
	// 2 つある」): ステージ1 の実装は名前の変更の欄を 2 つ持つ(tmux のセッションの行 `tmux-rename-input` とエージェントの行
	// `agents-rename-input-<key>`)。前= SessionsPanel 1・合計 15・後= SessionsPanel 2・合計 16(どちらも最小数。走査の数は今と同じ)。
	'src/components/SessionsPanel.svelte': 2,
};
const KNOWN_MINIMUM_TOTAL = 16;

// ---------------------------------------------------------------------------
// 走査の仕掛け(Svelte のマークアップから <input> / <textarea> の開きタグと属性を切り出す)
// ---------------------------------------------------------------------------

type AttrValue = { kind: 'static'; text: string } | { kind: 'expression'; text: string } | { kind: 'none' };

interface ParsedAttr {
	name: string;
	value: AttrValue;
}

interface FoundTag {
	tag: 'input' | 'textarea';
	/** 1 から数えた行 */
	line: number;
	attrs: ParsedAttr[];
}

interface TextField {
	file: string;
	line: number;
	tag: 'input' | 'textarea';
	/** 欄を特定する鍵の候補(先頭が代表) */
	keys: string[];
	attrs: ParsedAttr[];
	missing: string[];
}

/**
 * 正規表現のリテラルが始まる位置か(素朴な見分け): 直前の空白でない字が無いか、演算子・開き括弧・区切りなら正規表現、
 * 識別子・数・閉じ括弧の後ろなら割り算とみなす(`return` などの語の後ろも正規表現)。
 */
function regexCanStart(src: string, i: number, from: number): boolean {
	let j = i - 1;
	while (j >= from && /\s/.test(src[j]!)) j -= 1;
	if (j < from) return true;
	const p = src[j]!;
	if ('(,=:[!&|?{};+-*%<>~^'.includes(p)) return true;
	if (/[\w$]/.test(p)) {
		let k = j;
		while (k >= from && /[\w$]/.test(src[k]!)) k -= 1;
		return /^(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/.test(src.slice(k + 1, j + 1));
	}
	return false;
}

/** 正規表現のリテラルを読み飛ばす。`i` は開きの `/` の次。戻り値はフラグの後ろ。 */
function skipRegex(src: string, i: number): number {
	let inClass = false;
	while (i < src.length) {
		const c = src[i]!;
		if (c === '\\') {
			i += 2;
			continue;
		}
		if (c === '\n') break;
		if (c === '[') inClass = true;
		else if (c === ']') inClass = false;
		else if (c === '/' && !inClass) {
			i += 1;
			while (i < src.length && /[a-z]/i.test(src[i]!)) i += 1;
			return i;
		}
		i += 1;
	}
	throw new Error('unterminated regular expression literal');
}

/**
 * JS の式の中を読み飛ばす。`i` は `{` の次。戻り値は対応する `}` の次の位置。
 * 文字列・テンプレート・コメント・正規表現のリテラルの中の括弧と引用符は数えない。
 */
function skipJs(src: string, i: number): number {
	const from = i;
	let depth = 1;
	while (i < src.length) {
		const c = src[i]!;
		if (c === '"' || c === "'" || c === '`') {
			i = skipQuoted(src, i + 1, c);
			continue;
		}
		if (c === '/' && src[i + 1] === '/') {
			const nl = src.indexOf('\n', i);
			i = nl < 0 ? src.length : nl + 1;
			continue;
		}
		if (c === '/' && src[i + 1] === '*') {
			const end = src.indexOf('*/', i + 2);
			i = end < 0 ? src.length : end + 2;
			continue;
		}
		if (c === '/' && regexCanStart(src, i, from)) {
			i = skipRegex(src, i + 1);
			continue;
		}
		if (c === '{') depth += 1;
		else if (c === '}') {
			depth -= 1;
			if (depth === 0) return i + 1;
		}
		i += 1;
	}
	throw new Error('unterminated { … } expression');
}

/** 文字列(`'` / `"`)かテンプレート(`` ` ``。中の `${…}` は式として読む)を読み飛ばす。`i` は開きの引用符の次。 */
function skipQuoted(src: string, i: number, quote: string): number {
	while (i < src.length) {
		const c = src[i]!;
		if (c === '\\') {
			i += 2;
			continue;
		}
		if (c === quote) return i + 1;
		if (quote === '`' && c === '$' && src[i + 1] === '{') {
			i = skipJs(src, i + 2);
			continue;
		}
		i += 1;
	}
	throw new Error(quote === '`' ? 'unterminated template literal' : 'unterminated string');
}

/** 開きタグの属性部分(タグ名の後ろ)を読む。戻り値は属性と、タグの終わり(`>` の次)。 */
function readAttributes(src: string, i: number): { attrs: ParsedAttr[]; end: number } {
	const attrs: ParsedAttr[] = [];
	while (i < src.length) {
		while (i < src.length && /\s/.test(src[i]!)) i += 1;
		const c = src[i];
		if (c === undefined) break;
		if (c === '>') return { attrs, end: i + 1 };
		if (c === '/' && src[i + 1] === '>') return { attrs, end: i + 2 };
		if (c === '{') {
			// `{value}`(同じ名前の省略)か `{...rest}`(広げ)
			const end = skipJs(src, i + 1);
			const inner = src.slice(i + 1, end - 1).trim();
			attrs.push({ name: inner.startsWith('...') ? '{...}' : inner, value: { kind: 'expression', text: inner } });
			i = end;
			continue;
		}
		const nameMatch = /^[^\s=/>"'{}]+/.exec(src.slice(i));
		if (!nameMatch) throw new Error(`unexpected character ${JSON.stringify(c)} in a tag`);
		const name = nameMatch[0];
		i += name.length;
		let j = i;
		while (j < src.length && /\s/.test(src[j]!)) j += 1;
		if (src[j] !== '=') {
			attrs.push({ name, value: { kind: 'none' } });
			continue;
		}
		j += 1;
		while (j < src.length && /\s/.test(src[j]!)) j += 1;
		const q = src[j];
		if (q === '"' || q === "'") {
			// 引用の中に `{…}` があれば式(混ぜた値)として扱う
			let k = j + 1;
			let hasExpr = false;
			while (k < src.length && src[k] !== q) {
				if (src[k] === '{') {
					hasExpr = true;
					k = skipJs(src, k + 1);
					continue;
				}
				k += 1;
			}
			if (k >= src.length) throw new Error('unterminated attribute value');
			const text = src.slice(j + 1, k);
			attrs.push({ name, value: hasExpr ? { kind: 'expression', text } : { kind: 'static', text } });
			i = k + 1;
		} else if (q === '{') {
			const end = skipJs(src, j + 1);
			attrs.push({ name, value: { kind: 'expression', text: src.slice(j + 1, end - 1) } });
			i = end;
		} else {
			const m = /^[^\s>]+/.exec(src.slice(j));
			const text = m ? m[0].replace(/\/$/, '') : '';
			attrs.push({ name, value: { kind: 'static', text } });
			i = j + (m ? m[0].length : 0);
		}
	}
	throw new Error('unterminated tag');
}

/** input / textarea 以外のタグを読み飛ばす(属性の値の引用と `{…}` の中の `>` で止まらない)。`i` はタグ名の後ろ。戻り値は `>` の次。 */
function skipTag(src: string, i: number): number {
	while (i < src.length) {
		const c = src[i]!;
		if (c === '>') return i + 1;
		if (c === '{') {
			i = skipJs(src, i + 1);
			continue;
		}
		if (c === '"' || c === "'") {
			let k = i + 1;
			while (k < src.length && src[k] !== c) k = src[k] === '{' ? skipJs(src, k + 1) : k + 1;
			if (k >= src.length) throw new Error('unterminated attribute value');
			i = k + 1;
			continue;
		}
		i += 1;
	}
	throw new Error('unterminated tag');
}

/**
 * マークアップの中の <input> / <textarea> の開きタグを全部切り出す。ソースを前から読み、次を読み飛ばす:
 * - 最上位の `<script>…</script>` と `<style>…</style>`(Svelte では最上位にしか置けない=行の頭にあるものだけ)
 * - HTML のコメント `<!-- … -->`(タグの外・`{…}` の外・引用の外にあるものだけ。属性の値や式の中の `<!--` は字にすぎない)
 * - `{…}` の式(`{#if}`・`{value}`・`{@html …}` など)と、ほかのタグの属性(引用・`{…}` の中の `<input` を数えない)
 */
function findFieldTags(src: string): FoundTag[] {
	const out: FoundTag[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i]!;
		if (c === '{' && src[i + 1] === '/') {
			// ブロックの閉じ `{/if}`・`{/each}`(正規表現のリテラルではない)
			const end = src.indexOf('}', i);
			if (end < 0) throw new Error('unterminated {/…} block');
			i = end + 1;
			continue;
		}
		if (c === '{') {
			i = skipJs(src, i + 1);
			continue;
		}
		if (c !== '<') {
			i += 1;
			continue;
		}
		if (src.startsWith('<!--', i)) {
			const end = src.indexOf('-->', i + 4);
			if (end < 0) throw new Error('unterminated <!-- comment');
			i = end + 3;
			continue;
		}
		if (src[i + 1] === '/') {
			const end = src.indexOf('>', i);
			if (end < 0) throw new Error('unterminated closing tag');
			i = end + 1;
			continue;
		}
		const name = /^<([A-Za-z][\w:.-]*)/.exec(src.slice(i, i + 64))?.[1];
		if (!name) {
			i += 1;
			continue;
		}
		const lower = name.toLowerCase();
		const atLineStart = i === 0 || src[i - 1] === '\n';
		if ((lower === 'script' || lower === 'style') && atLineStart) {
			const close = new RegExp(`</${lower}\\s*>`, 'gi');
			close.lastIndex = i;
			const m = close.exec(src);
			if (!m) throw new Error(`unterminated top-level <${lower}>`);
			i = m.index + m[0].length;
			continue;
		}
		const afterName = i + 1 + name.length;
		if (lower === 'input' || lower === 'textarea') {
			const { attrs, end } = readAttributes(src, afterName);
			out.push({ tag: lower, line: src.slice(0, i).split('\n').length, attrs });
			i = end;
			continue;
		}
		i = skipTag(src, afterName);
	}
	return out;
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'email']);

function attr(tag: FoundTag, name: string): ParsedAttr | undefined {
	return tag.attrs.find((a) => a.name.toLowerCase() === name);
}

/** 文字の欄か: <textarea>・type の無い <input>・type が text / search / url / email / 式の <input>。 */
function isTextField(tag: FoundTag): boolean {
	if (tag.tag === 'textarea') return true;
	const type = attr(tag, 'type');
	if (!type) return true;
	if (type.value.kind !== 'static') return true; // 式か、`type` だけ(値なし)= 既定の text
	return TEXT_INPUT_TYPES.has(type.value.text.trim().toLowerCase());
}

const REQUIRED_ATTRS = ['autocapitalize', 'autocorrect'] as const;

function staticOff(tag: FoundTag, name: string): boolean {
	const a = attr(tag, name);
	return a !== undefined && a.value.kind === 'static' && a.value.text === 'off';
}

const KEY_ATTRS = ['data-testid', 'id', 'aria-label', 'name', 'placeholder', 'class'];

/** ファイルのソースから文字の欄を集める(鍵・欠けている属性つき)。 */
function collectTextFields(file: string, source: string): TextField[] {
	const fields: TextField[] = [];
	for (const tag of findFieldTags(source)) {
		if (!isTextField(tag)) continue;
		const index = fields.length + 1;
		const keys: string[] = [];
		for (const name of KEY_ATTRS) {
			const a = attr(tag, name);
			if (a && a.value.kind === 'static' && a.value.text.trim() !== '') keys.push(`${name}=${a.value.text}`);
		}
		keys.push(`#${index}`);
		fields.push({
			file,
			line: tag.line,
			tag: tag.tag,
			keys,
			attrs: tag.attrs,
			missing: REQUIRED_ATTRS.filter((n) => !staticOff(tag, n)),
		});
	}
	return fields;
}

/** 許す一覧と照らすときに見るもの(.svelte の欄と .ts で作る欄に共通)。 */
interface Checked {
	file: string;
	/** 欄を特定する鍵の候補(先頭が代表) */
	keys: string[];
	/** 欠けている属性(空なら足りている) */
	missing: string[];
}

const allows = (entry: AllowedField, f: Checked) => entry.file === f.file && f.keys.includes(entry.key);

/** 許す一覧の点検: (b) 実在しない欄を指す項目・(c) 理由が空の項目。戻り値は赤の理由の一覧(空なら緑)。 */
function auditAllowlist(allowed: AllowedField[], fields: Checked[]): string[] {
	const problems: string[] = [];
	for (const entry of allowed) {
		if (entry.reason.trim() === '') problems.push(`(c) the entry ${entry.file} ${entry.key} has no reason`);
		const hit = fields.some((f) => allows(entry, f));
		if (!hit) problems.push(`(b) the entry ${entry.file} ${entry.key} points at no text field (stale entry)`);
	}
	return problems;
}

/** 2 属性の欠けた文字の欄(許す一覧に当たるものは除く)。 */
function violations<T extends Checked>(fields: T[], allowed: AllowedField[]): T[] {
	return fields.filter((f) => f.missing.length > 0 && !allowed.some((e) => allows(e, f)));
}

// ---------------------------------------------------------------------------
// src/ の走査
// ---------------------------------------------------------------------------

/** テストのファイルか: 名前に `.test.` / `.spec.` を含むもの・`__fixtures__` / `__tests__` / `__mocks__` の下のもの(.svelte・.ts に共通)。 */
function isTestOnlySvelte(rel: string): boolean {
	const base = path.posix.basename(rel);
	if (/\.(test|spec)\./.test(base)) return true;
	return rel.split('/').some((seg) => seg === '__fixtures__' || seg === '__tests__' || seg === '__mocks__');
}

function listFiles(dir: string, wanted: (name: string) => boolean): string[] {
	const out: string[] = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...listFiles(full, wanted));
		else if (entry.isFile() && wanted(entry.name)) out.push(full);
	}
	return out;
}

/** src/ の下の、名前が `wanted` に合うファイル(リポジトリの根からの相対パス・テストのファイルを除く・並べたもの)。 */
function listSrcFiles(wanted: (name: string) => boolean): string[] {
	return listFiles(SRC_DIR, wanted)
		.map((f) => path.relative(REPO_ROOT, f).split(path.sep).join('/'))
		.filter((rel) => !isTestOnlySvelte(rel))
		.sort();
}

function scanSrc(): { files: string[]; fields: TextField[] } {
	const files = listSrcFiles((name) => name.endsWith('.svelte'));
	const fields: TextField[] = [];
	for (const rel of files) {
		let found: TextField[];
		try {
			found = collectTextFields(rel, fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));
		} catch (e) {
			throw new Error(`could not scan ${rel}: ${String(e)}`);
		}
		fields.push(...found);
	}
	return { files, fields };
}

const describeField = (f: TextField) => `${f.file}:${f.line} <${f.tag}> ${f.keys[0]} — missing ${f.missing.map((n) => `${n}="off"`).join(', ')}`;

// ---------------------------------------------------------------------------
// コードで作る欄(.ts / .svelte の中の `document.createElement('input' | 'textarea')`)の走査
// ---------------------------------------------------------------------------

/**
 * コードで作る欄のうち、意図して 2 属性を付けない文字の欄(鍵は `var=<変数>`・`data-testid=…`・`aria-label=…`・`class=…`・`id=…`・`#<番号>`)。
 * 2026-12-10 の時点では空。
 */
const ALLOWED_CREATED: AllowedField[] = [];

/**
 * (a) の既知の最小数: 作る所は src/editor/node-views/index.ts の 2 つ(taskMarkDOM の checkbox・buildPre のコードブロックの言語の欄
 * `code-lang-chip`)。うち文字の欄は code-lang-chip の 1 つ。
 */
const KNOWN_CREATED_SITES_PER_FILE: Record<string, number> = { 'src/editor/node-views/index.ts': 2 };
const KNOWN_CREATED_SITES_TOTAL = 2;
const KNOWN_CREATED_TEXT_PER_FILE: Record<string, number> = { 'src/editor/node-views/index.ts': 1 };
const KNOWN_CREATED_TEXT_TOTAL = 1;

interface CreatedSite extends Checked {
	line: number;
	tag: 'input' | 'textarea';
	/** 作った要素を入れた変数(`chip`・`this.field` など)。代入でなければ null */
	variable: string | null;
	/** その変数に設定した type(静的な値。式なら `{…}`)。無ければ空 */
	types: string[];
	/** 文字の欄か(textarea・type の設定なし・text / search / url / email・式) */
	text: boolean;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `document.createElement('input' | 'textarea')`(引用は ' " ` のどれでも・受け手は何でも)。 */
const CREATE_RE = /createElement\(\s*(['"`])(input|textarea)\1\s*\)/g;

/** 行の頭からその位置までがコメントか(素朴に: `//` の後ろ・`*` / `/*` / `<!--` で始まる行)。 */
function inCommentLine(source: string, at: number): boolean {
	const lineStart = source.lastIndexOf('\n', at - 1) + 1;
	const before = source.slice(lineStart, at);
	return /(^|[\s;{}()])\/\//.test(before) || /^\s*(\*|\/\*|<!--)/.test(before);
}

/** 作った要素を入れた変数: `const chip = document.` / `this.x: T = doc.` / `el = (document.` のように、呼び出しの直前が代入なら左辺。 */
function assignedVariable(source: string, at: number): string | null {
	const before = source.slice(Math.max(0, at - 240), at);
	const m = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*(?::[^=;{}()]*)?(?<![=!<>])=(?![=>])\s*\(?\s*(?:[\w$]+(?:\.[\w$]+)*\.)?$/.exec(before);
	return m ? m[1]! : null;
}

/**
 * ソースの中のコードで作る <input> / <textarea> を集める。どの呼び出しも(代入でなくても)1 つの「作る所」として数える(取りこぼさない)。
 * 変数がある所は、その呼び出しから、同じ変数に次に作る所(無ければファイルの終わり)までを見て、type と 2 属性を探す。
 */
function collectCreatedFields(file: string, source: string): CreatedSite[] {
	const calls: Array<{ at: number; tag: 'input' | 'textarea'; variable: string | null }> = [];
	for (const m of source.matchAll(CREATE_RE)) {
		if (inCommentLine(source, m.index)) continue;
		calls.push({ at: m.index, tag: m[2] as 'input' | 'textarea', variable: assignedVariable(source, m.index) });
	}
	const sites: CreatedSite[] = [];
	let textIndex = 0;
	for (const [n, call] of calls.entries()) {
		const line = source.slice(0, call.at).split('\n').length;
		if (call.variable === null) {
			const text = true; // 何を設定したか分からないので、文字の欄として 2 属性を求める(違えば許す一覧に理由を書く)
			textIndex += 1;
			sites.push({ file, line, tag: call.tag, variable: null, types: [], text, keys: [`#${textIndex}`], missing: [...REQUIRED_ATTRS] });
			continue;
		}
		const next = calls.slice(n + 1).find((c) => c.variable === call.variable);
		const scope = source.slice(call.at, next ? next.at : source.length);
		const v = `(?<![\\w$.])${escapeRe(call.variable)}`;
		const q = `(['"\`])`;
		const types: string[] = [];
		for (const t of scope.matchAll(new RegExp(`${v}\\.type\\s*=(?!=)\\s*(?:${q}([^'"\`]*)\\1)?`, 'g'))) types.push(t[1] ? t[2]!.trim().toLowerCase() : '{…}');
		for (const t of scope.matchAll(new RegExp(`${v}\\.setAttribute\\(\\s*${q}type\\1\\s*,\\s*(?:${q}([^'"\`]*)\\2)?`, 'g'))) types.push(t[2] ? t[3]!.trim().toLowerCase() : '{…}');
		const text = call.tag === 'textarea' || types.length === 0 || types.some((t) => t === '{…}' || TEXT_INPUT_TYPES.has(t));
		const setsOff = (name: string) => new RegExp(`${v}\\.setAttribute\\(\\s*${q}${name}\\1\\s*,\\s*${q}off\\2\\s*\\)`).test(scope);
		const staticAttr = (name: string) => new RegExp(`${v}\\.setAttribute\\(\\s*${q}${name}\\1\\s*,\\s*${q}([^'"\`]+)\\2`).exec(scope)?.[3];
		const prop = (name: string) => new RegExp(`${v}\\.${name}\\s*=(?!=)\\s*${q}([^'"\`]+)\\1`).exec(scope)?.[2];
		let index = '';
		if (text) {
			textIndex += 1;
			index = `#${textIndex}`;
		}
		const keys = [`var=${call.variable}`];
		const testid = staticAttr('data-testid');
		const label = staticAttr('aria-label');
		const cls = prop('className') ?? staticAttr('class');
		const id = prop('id') ?? staticAttr('id');
		if (testid) keys.unshift(`data-testid=${testid}`);
		if (label) keys.push(`aria-label=${label}`);
		if (cls) keys.push(`class=${cls}`);
		if (id) keys.push(`id=${id}`);
		if (index) keys.push(index);
		sites.push({ file, line, tag: call.tag, variable: call.variable, types, text, keys, missing: text ? REQUIRED_ATTRS.filter((a) => !setsOff(a)) : [] });
	}
	return sites;
}

/** src/ の .ts と .svelte(テストのファイルを除く)の、コードで作る欄。 */
function scanCreated(): { files: string[]; sites: CreatedSite[] } {
	const files = listSrcFiles((name) => name.endsWith('.ts') || name.endsWith('.svelte'));
	const sites: CreatedSite[] = [];
	for (const rel of files) sites.push(...collectCreatedFields(rel, fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')));
	return { files, sites };
}

const describeSite = (f: CreatedSite) => `${f.file}:${f.line} createElement('${f.tag}') ${f.keys[0]} — missing ${f.missing.map((n) => `setAttribute('${n}', 'off')`).join(', ')}`;

// ---------------------------------------------------------------------------
// AC5
// ---------------------------------------------------------------------------

describe('AC5(見張り): src/ の .svelte の文字の欄(<textarea>・type の無い / text / search / url / email / 式の <input>)はどれも autocapitalize="off"・autocorrect="off"', () => {
	const { files, fields } = scanSrc();
	const inFile = (file: string) => fields.filter((f) => f.file === file);

	it('前提: src/ の .svelte を読めた(テストのファイルと __fixtures__ を除く)', () => {
		expect(files.length, 'the .svelte files under src/').toBeGreaterThan(10);
		expect(files.some((f) => f.includes('__fixtures__')), '__fixtures__ is left out').toBe(false);
	});

	it('どの文字の欄も autocapitalize="off" と autocorrect="off" を持つ(許す一覧に書いた欄を除く)', () => {
		const bad = violations(fields, ALLOWED);
		expect(bad.map(describeField), `text fields without autocapitalize="off" / autocorrect="off" (${bad.length} of ${fields.length} scanned)`).toEqual([]);
	});

	it(`(a) 走査で見つかった文字の欄の数が既知の最小数(${KNOWN_MINIMUM_TOTAL})以上`, () => {
		expect(fields.length, `text fields found: ${fields.map((f) => `${f.file}:${f.line} ${f.keys[0]}`).join(' | ')}`).toBeGreaterThanOrEqual(KNOWN_MINIMUM_TOTAL);
	});

	it('(a) 既知のファイルごとに、少なくとも既知の数の文字の欄が見つかる(走査がファイルを読み落としていない)', () => {
		const short = Object.entries(KNOWN_MINIMUM_PER_FILE)
			.filter(([file, n]) => inFile(file).length < n)
			.map(([file, n]) => `${file}: found ${inFile(file).length}, expected at least ${n}`);
		expect(short).toEqual([]);
		expect(Object.values(KNOWN_MINIMUM_PER_FILE).reduce((a, b) => a + b, 0), 'the per-file minimums add up to the total').toBe(KNOWN_MINIMUM_TOTAL);
	});

	it('(a) 文字の欄でない <input>(AudioViewer / VideoViewer の type="range"・TmuxPanel / AgentsWindowView の type="checkbox")は数えない', () => {
		expect(inFile('src/components/AudioViewer.svelte'), 'AudioViewer has only a range').toEqual([]);
		expect(inFile('src/components/VideoViewer.svelte'), 'VideoViewer has only a range').toEqual([]);
		// 要件111 で改めた(B・期待は同じ): Show All の checkbox は SessionsPanel.svelte に移った。前= TmuxPanel.svelte。
		expect(inFile('src/components/SessionsPanel.svelte').some((f) => f.keys.includes('data-testid=tmux-show-all')), 'the Show All checkbox').toBe(false);
	});

	it('(b)(c) 許す一覧の各項目は実在する文字の欄を指し、理由が空でない', () => {
		expect(auditAllowlist(ALLOWED, fields)).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// 走査の仕掛けの自己点検(合成のソース)
// ---------------------------------------------------------------------------

describe('走査の仕掛けの自己点検(合成のソースで、切り出し・対象の判定・(b)(c) が正しく動く)', () => {
	const SAMPLE = `<script lang="ts">
	// <input type="text"> in a comment of the script is not a field
	const html = '<input type="text">';
	let value = $state('');
</script>

<!-- <input type="text" class="in-a-comment"> -->
<div>
	<input
		type="text"
		data-testid="multi-line"
		autocapitalize="off"
		autocorrect="off"
		oninput={(e) => {
			if (value.length > 3 && e.currentTarget.value !== '>') value = \`a\${'}'}b\`;
		}}
		class="a {value ? 'b' : 'c'}"
	/>
	<input data-testid="no-type" {value} onkeydown={(e) => e.key === '>' && go()} />
	<input type={kind} id="expr-type" autocapitalize="off" autocorrect="off">
	<input type="SEARCH" aria-label="Search" autocapitalize="off" autocorrect="on" />
	<input type="checkbox" data-testid="check" />
	<input type="range" min="0" max={n > 1 ? n : 1} />
	<input type="password" data-testid="pw" />
	<textarea id="ta" autocapitalize={'off'} autocorrect="off"></textarea>
	<input type=url placeholder=https autocapitalize=off autocorrect=off>
</div>

<style>
	input[type='text'] > .x { color: red; }
</style>
`;

	const fields = collectTextFields('src/components/Sample.svelte', SAMPLE);
	const byKey = (key: string) => fields.find((f) => f.keys.includes(key));

	it('script / style / コメントの中の <input> は数えず、checkbox / range / password は対象外。残りの 6 つを順に見つける', () => {
		expect(fields.map((f) => f.keys[0])).toEqual(['data-testid=multi-line', 'data-testid=no-type', 'id=expr-type', 'aria-label=Search', 'id=ta', 'placeholder=https']);
	});

	it('複数行の属性・`=>` と `>` を含む式・テンプレートの中の `}`・引用の中の `{…}` を越えて、タグの終わりを正しく見つける', () => {
		const multi = byKey('data-testid=multi-line')!;
		expect(multi.line).toBe(9);
		expect(multi.missing).toEqual([]);
		expect(multi.attrs.map((a) => a.name)).toEqual(['type', 'data-testid', 'autocapitalize', 'autocorrect', 'oninput', 'class']);
		expect(byKey('data-testid=no-type')!.line).toBe(19);
	});

	it('欠けている属性を正しく言う: 無いもの・"on" のもの・式で書いたものは欠けとする', () => {
		expect(byKey('data-testid=no-type')!.missing).toEqual(['autocapitalize', 'autocorrect']);
		expect(byKey('aria-label=Search')!.missing).toEqual(['autocorrect']);
		expect(byKey('id=ta')!.missing).toEqual(['autocapitalize']);
		expect(byKey('id=expr-type')!.missing).toEqual([]);
		expect(byKey('placeholder=https')!.missing).toEqual([]);
	});

	it('許す一覧に当たる欄は違反から外れ、当たらない欄は残る', () => {
		const allowed: AllowedField[] = [{ file: 'src/components/Sample.svelte', key: 'data-testid=no-type', reason: 'a sample' }];
		expect(violations(fields, allowed).map((f) => f.keys[0])).toEqual(['aria-label=Search', 'id=ta']);
		expect(auditAllowlist(allowed, fields)).toEqual([]);
	});

	it('(b) 実在しない欄を指す項目(鍵の違い・ファイルの違い)は赤の理由になる', () => {
		const problems = auditAllowlist(
			[
				{ file: 'src/components/Sample.svelte', key: 'data-testid=gone', reason: 'removed field' },
				{ file: 'src/components/Other.svelte', key: 'data-testid=no-type', reason: 'wrong file' },
				{ file: 'src/components/Sample.svelte', key: 'data-testid=check', reason: 'a checkbox is not a text field' },
			],
			fields,
		);
		expect(problems).toHaveLength(3);
		expect(problems.every((p) => p.startsWith('(b)'))).toBe(true);
	});

	it('(c) 理由が空(空白だけを含む)の項目は赤の理由になる', () => {
		const problems = auditAllowlist([{ file: 'src/components/Sample.svelte', key: 'id=ta', reason: '  ' }], fields);
		expect(problems).toEqual(['(c) the entry src/components/Sample.svelte id=ta has no reason']);
	});

	it('コメントの中の「<style>」「<script>」という字で、後ろのマークアップを読み落とさない', () => {
		const src = '<script>let a = 1;</script>\n<!-- the rules are in the `<style>` below; see <script> too -->\n<input data-testid="after-comment" />\n<style>\n.x { color: red; }\n</style>\n';
		expect(collectTextFields('x.svelte', src).map((f) => f.keys[0])).toEqual(['data-testid=after-comment']);
	});

	it('閉じていないタグは黙って飛ばさずに投げる(読み落としを緑にしない)', () => {
		expect(() => collectTextFields('x.svelte', '<input type="text" oninput={() => {')).toThrow();
	});
});

describe('走査の仕掛けの自己点検(code-review 1 回目の指摘 2: 属性の値・式の中の `<style` / `<!--`・正規表現のリテラルで、後ろの欄を黙って取りこぼさない)', () => {
	const keysOf = (src: string) => collectTextFields('x.svelte', src).map((f) => f.keys[0]);

	it('属性の値の中の `<style>` の後ろの欄を見つける(行の頭にない `<style` は最上位の style ではない)', () => {
		const src = '<button title="put it in <style> tags">x</button>\n<input data-testid="after-style-in-attr" />\n<p>{x}</p>\n<style>\n.a { color: red; }\n</style>\n';
		expect(keysOf(src)).toEqual(['data-testid=after-style-in-attr']);
	});

	it('式の中の `\'<!--\'` の後ろの欄を見つける(式・引用の中の `<!--` はコメントの始まりではない)', () => {
		const src = "<p>{'<!--'}</p>\n<input data-testid=\"after-comment-in-expr\" />\n<p title=\"<!-- not a comment\">y</p>\n<input data-testid=\"after-comment-in-attr\" />\n<p>{'-->'}</p>\n";
		expect(keysOf(src)).toEqual(['data-testid=after-comment-in-expr', 'data-testid=after-comment-in-attr']);
	});

	it('属性の値・式の中の `<input` は欄として数えない', () => {
		const src = '<div title="<input type=text>">{\'<input type="text">\'}</div>\n<input data-testid="real" />\n';
		expect(keysOf(src)).toEqual(['data-testid=real']);
	});

	it('コメントの中で行の頭にある `<style>` で、後ろのマークアップを読み落とさない(コメントを先に読み飛ばす)', () => {
		const src = '<!--\n<style>\n-->\n<input data-testid="after-comment-style" />\n<style>\n.a { color: red; }\n</style>\n';
		expect(keysOf(src)).toEqual(['data-testid=after-comment-style']);
	});

	it('式の中の正規表現のリテラル(引用符・括弧・`/` を含む)で投げず、後ろの欄も見つける。割り算は正規表現と取り違えない', () => {
		const src = [
			'<input data-testid="re-in-attr" autocapitalize="off" autocorrect="off" oninput={(e) => (v = e.currentTarget.value.replace(/[\'"{]/g, \'\'))} />',
			'<p>{text.replace(/^https?:\\/\\//, \'\')}</p>',
			'<p>{a / b} {(c) / 2}</p>',
			'<input data-testid="after-regex" />',
		].join('\n');
		const fields = collectTextFields('x.svelte', src);
		expect(fields.map((f) => f.keys[0])).toEqual(['data-testid=re-in-attr', 'data-testid=after-regex']);
		expect(fields[0]!.missing).toEqual([]);
	});

	it('閉じていない HTML のコメント・最上位の <style> は黙って飛ばさずに投げる', () => {
		expect(() => collectTextFields('x.svelte', '<!-- open\n<input data-testid="x" />')).toThrow();
		expect(() => collectTextFields('x.svelte', '<style>\n.a {}\n<input data-testid="x" />')).toThrow();
	});
});

// ---------------------------------------------------------------------------
// AC5(コードで作る欄)— code-review / reviewer 1 回目の指摘 1(node-views の code-lang-chip が見張りから見えなかった)
// ---------------------------------------------------------------------------

describe('AC5(見張り・コードで作る欄): src/ の .ts と .svelte で document.createElement(\'input\' | \'textarea\') した文字の欄は、setAttribute(\'autocapitalize\', \'off\')・setAttribute(\'autocorrect\', \'off\') を持つ', () => {
	const { files, sites } = scanCreated();
	const textSites = sites.filter((s) => s.text);
	const inFile = (list: CreatedSite[], file: string) => list.filter((s) => s.file === file);

	it('前提: src/ の .ts と .svelte を読めた(テストのファイルを除く)', () => {
		expect(files.filter((f) => f.endsWith('.ts')).length, 'the .ts files under src/').toBeGreaterThan(10);
		expect(files.some((f) => /\.(test|spec)\./.test(f)), 'test files are left out').toBe(false);
	});

	it('どの文字の欄も setAttribute(\'autocapitalize\', \'off\') と setAttribute(\'autocorrect\', \'off\') を持つ(許す一覧に書いた欄を除く)', () => {
		const bad = violations(textSites, ALLOWED_CREATED);
		expect(bad.map(describeSite), `created text fields without autocapitalize / autocorrect "off" (${bad.length} of ${textSites.length})`).toEqual([]);
	});

	it(`(a) 作る所の数が既知の最小数(${KNOWN_CREATED_SITES_TOTAL})以上で、うち文字の欄が既知の最小数(${KNOWN_CREATED_TEXT_TOTAL})以上`, () => {
		const list = sites.map((s) => `${s.file}:${s.line} ${s.keys[0]}${s.text ? ' (text)' : ''}`).join(' | ');
		expect(sites.length, `createElement sites found: ${list}`).toBeGreaterThanOrEqual(KNOWN_CREATED_SITES_TOTAL);
		expect(textSites.length, `created text fields found: ${list}`).toBeGreaterThanOrEqual(KNOWN_CREATED_TEXT_TOTAL);
	});

	it('(a) 既知のファイルごとに、少なくとも既知の数の作る所と文字の欄が見つかる', () => {
		const short = [
			...Object.entries(KNOWN_CREATED_SITES_PER_FILE).filter(([f, n]) => inFile(sites, f).length < n).map(([f, n]) => `${f}: ${inFile(sites, f).length} sites, expected at least ${n}`),
			...Object.entries(KNOWN_CREATED_TEXT_PER_FILE).filter(([f, n]) => inFile(textSites, f).length < n).map(([f, n]) => `${f}: ${inFile(textSites, f).length} text fields, expected at least ${n}`),
		];
		expect(short).toEqual([]);
		expect(Object.values(KNOWN_CREATED_SITES_PER_FILE).reduce((a, b) => a + b, 0)).toBe(KNOWN_CREATED_SITES_TOTAL);
		expect(Object.values(KNOWN_CREATED_TEXT_PER_FILE).reduce((a, b) => a + b, 0)).toBe(KNOWN_CREATED_TEXT_TOTAL);
	});

	it('(a) node-views の taskMarkDOM の checkbox は文字の欄に数えず、buildPre の code-lang-chip は文字の欄に数える', () => {
		const nv = inFile(sites, 'src/editor/node-views/index.ts');
		expect(nv.find((s) => s.variable === 'input')?.types, 'taskMarkDOM sets type checkbox').toEqual(['checkbox']);
		expect(nv.find((s) => s.variable === 'input')?.text).toBe(false);
		expect(nv.find((s) => s.keys.includes('data-testid=code-lang-chip'))?.text, 'code-lang-chip is a text field').toBe(true);
	});

	it('(b)(c) 許す一覧の各項目は実在する文字の欄を指し、理由が空でない', () => {
		expect(auditAllowlist(ALLOWED_CREATED, textSites)).toEqual([]);
	});
});

describe('走査の仕掛けの自己点検(コードで作る欄・合成のソース)', () => {
	const SAMPLE_TS = `// document.createElement('input') in a line comment is not a site
/**
 * const x = document.createElement('input'); in a doc comment is not a site
 */
export function a(): HTMLElement {
	const box = document.createElement('input');
	box.type = 'checkbox';
	const chip: HTMLInputElement = document.createElement("input");
	chip.type = 'text';
	chip.setAttribute('data-testid', 'chip');
	chip.setAttribute('autocapitalize', 'off');
	chip.setAttribute('autocorrect', 'off');
	const notes = document.createElement(\`textarea\`);
	notes.setAttribute('autocapitalize', 'off');
	return box;
}
export function b(doc: Document): HTMLElement {
	const input = doc.createElement('input');
	input.setAttribute('aria-label', 'Plain');
	if (input.type === 'checkbox') return input;
	const kind = doc.createElement('input');
	kind.setAttribute('type', mode);
	kind.setAttribute('autocapitalize', 'off');
	kind.setAttribute('autocorrect', 'off');
	this.field = document.createElement('input');
	this.field.type = 'SEARCH';
	this.field.className = 'f';
	host.append(document.createElement('input'));
	return input;
}
export function c(): HTMLElement {
	const input = document.createElement('input');
	input.setAttribute('autocapitalize', 'off');
	input.setAttribute('autocorrect', 'off');
	return input;
}
`;
	const sites = collectCreatedFields('src/x.ts', SAMPLE_TS);
	const byKey = (key: string) => sites.find((s) => s.keys.includes(key));

	it('コメントの中の呼び出しは数えず、残りの 8 つの作る所を順に見つける(代入でないものも数える)', () => {
		expect(sites.map((s) => [s.line, s.variable])).toEqual([
			[6, 'box'],
			[8, 'chip'],
			[13, 'notes'],
			[18, 'input'],
			[21, 'kind'],
			[25, 'this.field'],
			[28, null],
			[32, 'input'],
		]);
	});

	it('type を見て文字の欄を決める: checkbox は対象外・type の設定なし / text / SEARCH / 式 / textarea / 変数の無い所は対象', () => {
		expect(sites.map((s) => s.text)).toEqual([false, true, true, true, true, true, true, true]);
		expect(byKey('var=box')!.types).toEqual(['checkbox']);
		expect(byKey('var=kind')!.types).toEqual(['{…}']);
		expect(byKey('var=this.field')!.types).toEqual(['search']);
		expect(sites[3]!.types, '`input.type === ...` is a comparison, not a setting').toEqual([]);
	});

	it('欠けている属性を正しく言う。同じ名前の変数でも、次に作る所より後ろの setAttribute は前の欄のものにしない', () => {
		expect(byKey('data-testid=chip')!.missing).toEqual([]);
		expect(byKey('var=notes')!.missing).toEqual(['autocorrect']);
		expect(sites[3]!.missing, 'the first `input` (function b) has neither; the one in c() does not count for it').toEqual(['autocapitalize', 'autocorrect']);
		expect(sites[7]!.missing).toEqual([]);
		expect(byKey('var=kind')!.missing).toEqual([]);
		expect(byKey('class=f')!.missing).toEqual(['autocapitalize', 'autocorrect']);
		expect(sites[6]!.missing, 'a call that is not assigned cannot be checked').toEqual(['autocapitalize', 'autocorrect']);
	});

	it('鍵: data-testid を先頭に、var=・aria-label=・class=・#<文字の欄の番号> を候補に持つ', () => {
		expect(byKey('data-testid=chip')!.keys).toEqual(['data-testid=chip', 'var=chip', '#1']);
		expect(sites[3]!.keys).toEqual(['var=input', 'aria-label=Plain', '#3']);
		expect(byKey('var=this.field')!.keys).toEqual(['var=this.field', 'class=f', '#5']);
		expect(sites[6]!.keys).toEqual(['#6']);
	});

	it('許す一覧: 当たる欄は違反から外れ、(b) 実在しない欄・文字の欄でない欄を指す項目と (c) 理由が空の項目は赤の理由になる', () => {
		const textSites = sites.filter((s) => s.text);
		const allowed: AllowedField[] = [{ file: 'src/x.ts', key: '#6', reason: 'a sample without a variable' }];
		expect(violations(textSites, allowed).map((s) => s.line)).toEqual([13, 18, 25]);
		expect(auditAllowlist(allowed, textSites)).toEqual([]);
		const problems = auditAllowlist(
			[
				{ file: 'src/x.ts', key: 'var=gone', reason: 'removed' },
				{ file: 'src/x.ts', key: 'var=box', reason: 'a checkbox is not a text field' },
				{ file: 'src/x.ts', key: 'var=notes', reason: ' ' },
			],
			textSites,
		);
		expect(problems).toEqual([
			'(b) the entry src/x.ts var=gone points at no text field (stale entry)',
			'(b) the entry src/x.ts var=box points at no text field (stale entry)',
			'(c) the entry src/x.ts var=notes has no reason',
		]);
	});
});
