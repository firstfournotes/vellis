/**
 * 要件127 の受け入れテスト(docs/requirements/req-127.md)— タイトルバーの Agents のボタンのアイコン・command・置き場
 * (ソース検査・unit プロジェクト。AC-127-3・4・7)
 *
 * DOM の振る舞い(並び・名前・待ちの印・押したときの invoke・見た目)は
 * `src/components/layout/TitleBar.req127.wiring.test.ts`(AC-127-1・2・3・5)が見る。
 *
 * ## 判定するもの
 * - AC-127-4(契約4): sprite(`src/routes/+page.svelte`)と正本のモック(`docs/review/ui-mock.html`)のそれぞれに `i-agents` が
 *   ちょうど 1 つあり、viewBox="0 0 24 24"・中身(字形)が同じ。字形は「並んだ行と状態の点」の線の絵:
 *   - 線のアイコン: 中身は `<circle>` と `<path>`(と `<line>`)だけ。fill の塗り(`fill="currentColor"` など)と `stroke="none"` が無い
 *   - 点: 小さな丸(`<circle>`・r が 0 より大きく 3 以下)が 1 つ以上あり、すべて左の側(cx + r ≤ 10)
 *   - 行: 丸より右に、水平の線(長さ 5 以上)がちょうど 3 段。段の y は互いに 3 以上離れ、すべて 3〜21
 *   - ほかの線が無い(水平でない線分・丸の左や丸に重なる線が無い)。点はすべて viewBox(0〜24)の中
 *   - 字形がほかの symbol のどれとも同じでない(i-list-ul などの写しでない)
 *   id の重複・sprite が 1 か所・sprite の全 symbol がモックにあり字形が同じことは `ui-invariants-stage2.acceptance.test.ts`(無改変)が見る
 * - AC-127-3(契約3 の 2): フロントのソース(テストを除く)に `toggle_agents_window` が無い(切り替えはメニューだけ)。
 *   `generate_handler!` の 2 つの一覧の Agents 系の command(名前に agent / claude を含むもの)が決まった 21 個のまま
 *   (`agents_show_window` を含む。登録時点の 19 個 + 登録の後に main に入った要件124・要件125 の 2 個)。一覧の全体の固定は `go-to-path.acceptance.test.ts` の「Tauri command が増えていない」(無改変)
 * - AC-127-7(契約1 の 4・契約5): Agents の窓(`src/routes/agents/`)と Usage の窓(`src/routes/usage/`)の import の木に
 *   `TitleBar.svelte` が無く、`Show Agents`・`title-bar-agents`・`i-agents` / `name="agents"` を書くファイルも無い。
 *   文書の窓の `+page.svelte` の `<TitleBar` はちょうど 1 つ(`title-bar.page-wiring.acceptance.test.ts` も見る)。
 *   TitleBar.svelte の import は相対パス・`$lib/`・`svelte` だけ(新しいパッケージを読まない)。
 *   依存の集合(package.json・Cargo.toml)の固定は `go-to-path.acceptance.test.ts`(AC-60-20。無改変)
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * 1. 「左に小さな丸、右に横線の行を 3 段」は、丸が 1 つ(状態の点)でも 3 つ(行ごとの点)でも通す。契約の文は数を決めていない。
 *    丸は `<circle>` で描く(path の円弧で描いた丸は読まない。ほかの symbol も丸は `<circle>`=i-search・i-more・i-dot・i-list-ul)
 * 2. 「線の絵(ほかのアイコンと同じ `stroke`)」を字面どおりに取り、丸も塗らない(i-list-ul の塗りの点の写しは赤)
 * 3. 線は `<path>` の直線(M/L/H/V/Z)か `<line>`。円弧・曲線は読まない(横線の行は直線)
 * 4. 「小さな」は r ≤ 3、「左」は丸の右端 x ≤ 10、「行」は長さ 5 以上の水平の線で、段の間は 3 以上(24 の viewBox で 3 段が見分けられる)
 * 5. AC-127-3 の「invoke_handler の一覧が変わらない」は、全体の固定(go-to-path)に重ねて、Agents 系の名前の集合をここでも固定する
 *    (同時に進むほかの要件が別の command を足しても、この要件の判定は Agents 系だけを見る)
 *
 * ## 実装前に赤になる理由
 * - sprite とモックに `i-agents` が無い(AC-127-4 の sprite / モックの件がすべて赤)
 * - `toggle_agents_window`・Agents 系の command の集合・AC-127-7 の件は実装前から緑(壊さないことの固定)
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../../..');
const SRC = resolve(REPO_ROOT, 'src');
const SPRITE_PAGE = resolve(REPO_ROOT, 'src/routes/+page.svelte');
const MOCK_HTML = resolve(REPO_ROOT, 'docs/review/ui-mock.html');
const TITLE_BAR = resolve(REPO_ROOT, 'src/components/layout/TitleBar.svelte');
const LIB_RS = resolve(REPO_ROOT, 'src-tauri/src/lib.rs');

const SOURCES = [
	{ label: 'sprite(src/routes/+page.svelte)', path: SPRITE_PAGE },
	{ label: '正本のモック(docs/review/ui-mock.html)', path: MOCK_HTML }
] as const;

const EPS = 1e-6;

// ---------------------------------------------------------------------------
// helpers(symbol と字形)
// ---------------------------------------------------------------------------

type IconSymbol = { id: string; attrs: string; inner: string };

function symbolsIn(text: string): IconSymbol[] {
	return [...text.matchAll(/<symbol\s+id="(i-[\w-]+)"([^>]*)>([\s\S]*?)<\/symbol>/g)].map((m) => ({
		id: m[1],
		attrs: m[2],
		inner: m[3].replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim()
	}));
}

type Point = { x: number; y: number };
type Segment = { a: Point; b: Point };
type Circle = { cx: number; cy: number; r: number };
type Span = { y: number; x1: number; x2: number };

const D_TOKEN = /[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const near = (a: number, b: number) => Math.abs(a - b) <= EPS;
const isHorizontal = (s: Segment) => near(s.a.y, s.b.y) && !near(s.a.x, s.b.x);
const fmtSegment = (s: Segment) => `(${s.a.x},${s.a.y})→(${s.b.x},${s.b.y})`;

/** path の d を絶対座標の線分に。読むのは M/L/H/V/Z だけ(ほかは投げる)。 */
function segmentsOfPath(d: string): Segment[] {
	const junk = d.replace(D_TOKEN, '').replace(/[\s,]+/g, '');
	if (junk !== '') throw new Error(`d に読めない字がある(${junk})`);
	const tokens: string[] = d.match(D_TOKEN) ?? [];
	const isCommand = (t: string | undefined) => t !== undefined && /^[a-zA-Z]$/.test(t);
	const segments: Segment[] = [];
	let cur: Point = { x: 0, y: 0 };
	let start = cur;
	let moved = false;
	let cmd = '';
	let i = 0;
	const take = (): number => {
		const t = tokens[i];
		if (t === undefined || isCommand(t)) throw new Error(`コマンド ${cmd} の数が足りない`);
		i += 1;
		return Number(t);
	};
	const pt = (x: number, y: number): Point => ({ x: round6(x), y: round6(y) });
	const lineTo = (to: Point) => {
		segments.push({ a: cur, b: to });
		cur = to;
	};
	while (i < tokens.length) {
		if (isCommand(tokens[i])) {
			cmd = tokens[i];
			i += 1;
			if (!'MLHVZ'.includes(cmd.toUpperCase())) throw new Error(`直線でないコマンド ${cmd} がある`);
			if (cmd.toUpperCase() === 'Z') {
				if (!(near(cur.x, start.x) && near(cur.y, start.y))) lineTo(start);
				continue;
			}
		} else if (cmd === '') throw new Error('d がコマンドで始まっていない');
		else if (cmd.toUpperCase() === 'Z') throw new Error('Z の後ろに数がある');
		else if (cmd === 'M') cmd = 'L';
		else if (cmd === 'm') cmd = 'l';
		const rel = cmd === cmd.toLowerCase();
		const kind = cmd.toUpperCase();
		if (kind !== 'M' && !moved) throw new Error('d が M で始まっていない');
		if (kind === 'M') {
			const x = take();
			const y = take();
			cur = rel ? pt(cur.x + x, cur.y + y) : pt(x, y);
			start = cur;
			moved = true;
		} else if (kind === 'L') {
			const x = take();
			const y = take();
			lineTo(rel ? pt(cur.x + x, cur.y + y) : pt(x, y));
		} else if (kind === 'H') {
			const x = take();
			lineTo(pt(rel ? cur.x + x : x, cur.y));
		} else {
			const y = take();
			lineTo(pt(cur.x, rel ? cur.y + y : y));
		}
	}
	return segments;
}

/** 同じ y で端が接するか重なる水平の線分をつなぐ。 */
function horizontalSpans(segments: Segment[]): Span[] {
	const spans = segments
		.filter(isHorizontal)
		.map((s) => ({ y: s.a.y, x1: Math.min(s.a.x, s.b.x), x2: Math.max(s.a.x, s.b.x) }))
		.sort((p, q) => p.y - q.y || p.x1 - q.x1);
	const merged: Span[] = [];
	for (const s of spans) {
		const last = merged[merged.length - 1];
		if (last && near(last.y, s.y) && s.x1 <= last.x2 + EPS) last.x2 = Math.max(last.x2, s.x2);
		else merged.push({ ...s });
	}
	return merged;
}

function attrNum(attrs: string, name: string): number {
	const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(attrs);
	return m ? Number(m[1]) : NaN;
}

const ASPECTS = ['stroke', 'lines', 'dot', 'rows', 'extra'] as const;
type Aspect = (typeof ASPECTS)[number];
type Report = Record<Aspect, string[]>;
const emptyReport = (): Report => ({ stroke: [], lines: [], dot: [], rows: [], extra: [] });
const redAspects = (r: Report): Aspect[] => ASPECTS.filter((k) => r[k].length > 0);

/** 「並んだ行と状態の点」の線の絵かを観点ごとに判定する(投げない)。 */
function inspectAgentsGlyph(inner: string, attrs = ''): Report {
	const report = emptyReport();
	const tag = /<(path|circle|line)\b([^>]*?)\/?>(?:\s*<\/\1>)?/g;
	const elements = [...inner.matchAll(tag)].map((m) => ({ kind: m[1], attrs: m[2] }));
	const others = inner.replace(tag, '').trim();
	if (elements.length === 0) report.stroke.push('<path> / <circle> / <line> が無い');
	if (others !== '') report.stroke.push(`<path> / <circle> / <line> でない中身がある: ${others}`);
	const markup = `${attrs} ${inner}`;
	for (const m of markup.matchAll(/\bfill\s*[=:]\s*["']?\s*([^"';\s>]+)/g)) {
		if (m[1] !== 'none') report.stroke.push(`fill="${m[1]}"(塗り)がある`);
	}
	if (/\bstroke\s*[=:]\s*["']?\s*none\b/.test(markup)) report.stroke.push('stroke="none"(線を消している)がある');

	const circles: Circle[] = [];
	const segments: Segment[] = [];
	for (const el of elements) {
		if (el.kind === 'circle') {
			const c = { cx: attrNum(el.attrs, 'cx'), cy: attrNum(el.attrs, 'cy'), r: attrNum(el.attrs, 'r') };
			if ([c.cx, c.cy, c.r].some((n) => !Number.isFinite(n))) report.lines.push(`<circle${el.attrs}> の cx / cy / r が読めない`);
			else circles.push(c);
		} else if (el.kind === 'line') {
			const n = ['x1', 'y1', 'x2', 'y2'].map((k) => attrNum(el.attrs, k));
			if (n.some((v) => !Number.isFinite(v))) report.lines.push(`<line${el.attrs}> の座標が読めない`);
			else segments.push({ a: { x: round6(n[0]), y: round6(n[1]) }, b: { x: round6(n[2]), y: round6(n[3]) } });
		} else {
			const d = /(?:^|\s)d\s*=\s*"([^"]*)"/.exec(el.attrs);
			if (!d) {
				report.lines.push('d の無い <path> がある');
				continue;
			}
			try {
				segments.push(...segmentsOfPath(d[1]));
			} catch (e) {
				report.lines.push(`${e instanceof Error ? e.message : String(e)} — d="${d[1]}"`);
			}
		}
	}
	if (report.lines.length > 0) {
		const why = `読めないので判定できない(${report.lines[0]})`;
		for (const k of ['dot', 'rows', 'extra'] as const) report[k].push(why);
		return report;
	}
	const outside =
		segments.flatMap((s) => [s.a, s.b]).some((p) => p.x < -EPS || p.x > 24 + EPS || p.y < -EPS || p.y > 24 + EPS) ||
		circles.some((c) => c.cx - c.r < -EPS || c.cx + c.r > 24 + EPS || c.cy - c.r < -EPS || c.cy + c.r > 24 + EPS);
	if (outside) report.lines.push('viewBox(0〜24)の外を描く');

	// --- 点 ---
	if (circles.length === 0) report.dot.push('小さな丸(<circle>)が無い');
	for (const c of circles) {
		if (!(c.r > EPS && c.r <= 3 + EPS)) report.dot.push(`丸の r=${c.r}(0 より大きく 3 以下であること)`);
		if (c.cx + c.r > 10 + EPS) report.dot.push(`丸 (${c.cx},${c.cy}) r=${c.r} が左の側にない(右端 x≤10 であること)`);
	}
	const dotRight = circles.length > 0 ? Math.max(...circles.map((c) => c.cx + c.r)) : 0;

	// --- 行 ---
	const spans = horizontalSpans(segments);
	const rows = spans.filter((s) => s.x1 >= dotRight - EPS && s.x2 - s.x1 >= 5 - EPS);
	if (rows.length !== 3) {
		report.rows.push(
			`丸より右の長さ 5 以上の水平の線が ${rows.length} 段(3 段であること)。水平の線: ${spans.map((s) => `y=${s.y} x=${s.x1}〜${s.x2}`).join(' / ') || 'なし'}`
		);
	} else {
		const ys = rows.map((s) => s.y).sort((a, b) => a - b);
		if (ys[1] - ys[0] < 3 - EPS || ys[2] - ys[1] < 3 - EPS) report.rows.push(`段の y が近すぎる(${ys.join('・')}。3 以上離れること)`);
		if (ys[0] < 3 - EPS || ys[2] > 21 + EPS) report.rows.push(`段の y が 3〜21 の外(${ys.join('・')})`);
	}

	// --- ほかの線 ---
	report.extra.push(...segments.filter((s) => !isHorizontal(s)).map((s) => `水平でない線分 ${fmtSegment(s)}`));
	report.extra.push(...spans.filter((s) => !rows.includes(s)).map((s) => `行でない水平の線 y=${s.y} x=${s.x1}〜${s.x2}`));
	return report;
}

function agentsSymbols(path: string): IconSymbol[] {
	return symbolsIn(readFileSync(path, 'utf8')).filter((s) => s.id === 'i-agents');
}

function agentsReport(path: string): Report {
	const found = agentsSymbols(path);
	expect(found, 'i-agents の個数').toHaveLength(1);
	return inspectAgentsGlyph(found[0].inner, found[0].attrs);
}

// ---------------------------------------------------------------------------
// 判定の道具の確かめ(見本の字形。実装の前から緑)
// ---------------------------------------------------------------------------

const ACCEPTED: ReadonlyArray<{ label: string; inner: string }> = [
	{ label: '状態の点 1 つ+行 3 段', inner: '<circle cx="5.5" cy="12" r="2"/><path d="M11 7h9M11 12h9M11 17h9"/>' },
	{
		label: '行ごとの点 3 つ(線の丸)+行 3 段',
		inner: '<circle cx="5" cy="7" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="5" cy="17" r="1.5"/><path d="M9.5 7H20M9.5 12H20M9.5 17H20"/>'
	},
	{
		label: '行を <line> で描く・長さの違う行',
		inner: '<circle cx="5" cy="12" r="2"/><line x1="10" y1="6.5" x2="20" y2="6.5"/><line x1="10" y1="12" x2="18" y2="12"/><line x1="10" y1="17.5" x2="16" y2="17.5"/>'
	}
];

const REJECTED: ReadonlyArray<{ label: string; inner: string; red: Aspect[] }> = [
	{
		label: 'i-list-ul の写し(塗りの点)',
		inner:
			'<circle cx="5" cy="7" r="1.2" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="5" cy="17" r="1.2" fill="currentColor" stroke="none"/><path d="M9.5 7H20M9.5 12H20M9.5 17H20"/>',
		red: ['stroke']
	},
	{ label: '丸が無い(行だけ)', inner: '<path d="M4 7h16M4 12h16M4 17h16"/>', red: ['dot'] },
	{ label: '行が 2 段', inner: '<circle cx="5" cy="12" r="2"/><path d="M10 9h10M10 15h10"/>', red: ['rows'] },
	{ label: '行が 4 段', inner: '<circle cx="5" cy="12" r="2"/><path d="M10 5h10M10 10h10M10 15h10M10 20h10"/>', red: ['rows'] },
	{ label: '丸が右にある', inner: '<circle cx="19" cy="12" r="2"/><path d="M3 7h10M3 12h10M3 17h10"/>', red: ['dot', 'rows', 'extra'] },
	{ label: '丸が大きい(r=6)', inner: '<circle cx="7" cy="12" r="6"/><path d="M14 7h7M14 12h7M14 17h7"/>', red: ['dot'] },
	{ label: '縦の線がある', inner: '<circle cx="5" cy="12" r="2"/><path d="M10 7h10M10 12h10M10 17h10M10 4v16"/>', red: ['extra'] },
	{ label: '行が曲線', inner: '<circle cx="5" cy="12" r="2"/><path d="M10 7q5-2 10 0M10 12h10M10 17h10"/>', red: ['lines', 'dot', 'rows', 'extra'] },
	{ label: '行が短い(長さ 3)', inner: '<circle cx="5" cy="12" r="2"/><path d="M10 7h3M10 12h3M10 17h3"/>', red: ['rows', 'extra'] },
	{
		label: 'ロボットの顔(四角と丸)',
		inner: '<rect x="5" y="7" width="14" height="11" rx="2"/><circle cx="9.5" cy="12" r="1"/><circle cx="14.5" cy="12" r="1"/>',
		red: ['stroke', 'dot', 'rows']
	}
];

describe('要件127 判定の道具の確かめ: 「並んだ行と状態の点」の線の絵だけを通す(見本の字形。実装の前から緑)', () => {
	for (const s of ACCEPTED) {
		test(`通す: ${s.label}`, () => {
			expect(inspectAgentsGlyph(s.inner, ' viewBox="0 0 24 24"')).toEqual(emptyReport());
		});
	}
	for (const s of REJECTED) {
		test(`落とす: ${s.label} → ${s.red.join('・')}`, () => {
			expect(redAspects(inspectAgentsGlyph(s.inner, ' viewBox="0 0 24 24"'))).toEqual(s.red);
		});
	}
});

// ---------------------------------------------------------------------------
// AC-127-4 — sprite と正本のモックの i-agents
// ---------------------------------------------------------------------------

for (const src of SOURCES) {
	describe(`AC-127-4 ${src.label}: symbol i-agents は「並んだ行と状態の点」の線の絵`, () => {
		test('i-agents がちょうど 1 つあり、viewBox="0 0 24 24"', () => {
			const found = agentsSymbols(src.path);
			expect(found, 'i-agents の個数').toHaveLength(1);
			expect(found[0].attrs).toMatch(/viewBox="0 0 24 24"/);
		});

		test('線のアイコン: 中身は <circle> / <path> / <line> だけで、fill の塗りと stroke="none" が無い', () => {
			expect(agentsReport(src.path).stroke).toEqual([]);
		});

		test('線は直線だけで、点はすべて viewBox(0〜24)の中', () => {
			expect(agentsReport(src.path).lines).toEqual([]);
		});

		test('点: 小さな丸(r ≤ 3)が左の側(右端 x ≤ 10)に 1 つ以上', () => {
			expect(agentsReport(src.path).dot).toEqual([]);
		});

		test('行: 丸より右に長さ 5 以上の水平の線がちょうど 3 段(間は 3 以上・y は 3〜21)', () => {
			expect(agentsReport(src.path).rows).toEqual([]);
		});

		test('ほかの線が無い(水平でない線・行でない水平の線)', () => {
			expect(agentsReport(src.path).extra).toEqual([]);
		});

		test('字形がほかの symbol のどれとも同じでない', () => {
			const all = symbolsIn(readFileSync(src.path, 'utf8'));
			const mine = all.find((s) => s.id === 'i-agents');
			expect(mine, 'i-agents があること').toBeDefined();
			expect(all.filter((s) => s.id !== 'i-agents' && s.inner === mine?.inner).map((s) => s.id)).toEqual([]);
		});
	});
}

describe('AC-127-4: sprite とモックの i-agents は同じ字形', () => {
	test('両方の中身(空白を詰めたもの)と viewBox が同じ', () => {
		const [sprite] = agentsSymbols(SPRITE_PAGE);
		const [mock] = agentsSymbols(MOCK_HTML);
		expect(sprite, 'sprite の i-agents').toBeDefined();
		expect(mock, 'モックの i-agents').toBeDefined();
		expect(sprite.inner).toBe(mock.inner);
		expect(sprite.attrs.match(/viewBox="[^"]*"/)?.[0]).toBe(mock.attrs.match(/viewBox="[^"]*"/)?.[0]);
	});
});

// ---------------------------------------------------------------------------
// AC-127-3 — command は増やさず、切り替えの command をフロントから呼ばない
// ---------------------------------------------------------------------------

function listFiles(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		const abs = join(dir, name);
		if (statSync(abs).isDirectory()) {
			if (name === 'node_modules' || name === '__fixtures__') continue;
			out.push(...listFiles(abs));
		} else out.push(abs);
	}
	return out;
}

const frontendSources = () =>
	listFiles(SRC).filter((f) => /\.(svelte|ts|js)$/.test(f) && !/\.(test|spec)\.ts$/.test(f) && !/\.testkit\.ts$/.test(f));

function generateHandlerLists(): string[][] {
	const code = readFileSync(LIB_RS, 'utf-8');
	return [...code.matchAll(/generate_handler!\[([^\]]*)\]/g)].map((m) =>
		(m[1] ?? '')
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean)
			.map((s) => s.split('::').pop() as string)
	);
}

/**
 * Agents 系の command(名前に agent / claude を含むもの)。登録時点(2026-12-21・ca2aa04a)の 19 個に、
 * 登録の後に main に入った要件124・要件125 の 2 個を足したもの(要件127 は command を足さない)。
 */
const AGENT_COMMANDS = [
	'agents_snapshot',
	'agents_focus_session',
	'agents_set_always_on_top',
	'agents_mark_read',
	'agents_show_window',
	'agents_report_records',
	'agents_terminal_shown',
	'agents_ssh_hosts',
	'agents_set_remote_hosts',
	'agent_panel_list',
	'agent_panel_set_shown',
	'agent_panel_open',
	'agent_panel_new_session',
	'claude_attach_open',
	'agents_open_root',
	'agents_root_windows',
	'agent_root_pending',
	'agents_open_usage',
	'agents_end_session',
	'agents_show_root_window', // 要件124
	'agents_new_window' // 要件125
];

describe('AC-127-3: 新しい command を足さず、フロントは切り替え(toggle_agents_window)を呼ばない', () => {
	test('フロントのソース(テストを除く)に toggle_agents_window が無い', () => {
		const files = frontendSources();
		expect(files.length).toBeGreaterThan(50);
		const hits = files.filter((f) => readFileSync(f, 'utf-8').includes('toggle_agents_window')).map((f) => f.slice(REPO_ROOT.length + 1));
		expect(hits).toEqual([]);
	});

	test('generate_handler! の 2 つの一覧の Agents 系の command は決まった 21 個のまま(agents_show_window を含む)', () => {
		const lists = generateHandlerLists();
		expect(lists).toHaveLength(2);
		for (const list of lists) {
			const agentCommands = list.filter((n) => /agent|claude/.test(n));
			expect([...agentCommands].sort()).toEqual([...AGENT_COMMANDS].sort());
			expect(list.filter((n) => n === 'agents_show_window')).toHaveLength(1);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-127-7 — Agents の窓・Usage の窓には置かない・新しいパッケージを読まない
// ---------------------------------------------------------------------------

function stripComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** `src/routes/<dir>/` の .svelte / .ts と、そこから推移的に import される相対パス・`$lib` の .svelte / .ts。 */
function importTree(routeDir: string): Map<string, string> {
	const seen = new Map<string, string>();
	const queue: string[] = [];
	const enqueue = (abs: string) => {
		if (seen.has(abs)) return;
		let text: string;
		try {
			text = readFileSync(abs, 'utf8');
		} catch {
			return;
		}
		seen.set(abs, text);
		queue.push(abs);
	};
	const root = join(SRC, 'routes', routeDir);
	for (const name of readdirSync(root).sort()) {
		if (/\.(svelte|ts)$/.test(name) && !/\.test\.ts$/.test(name)) enqueue(join(root, name));
	}
	while (queue.length) {
		const abs = queue.shift() as string;
		const text = stripComments(seen.get(abs) as string);
		for (const m of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
			const spec = m[1];
			let target: string | null = null;
			if (spec.startsWith('$lib/')) target = join(SRC, 'lib', spec.slice('$lib/'.length));
			else if (spec.startsWith('.')) target = join(abs, '..', spec);
			if (!target) continue;
			if (target.endsWith('.svelte') || target.endsWith('.ts')) enqueue(target);
			else {
				enqueue(`${target}.ts`);
				enqueue(`${target}.svelte.ts`);
			}
		}
	}
	return seen;
}

describe('AC-127-7: Agents の窓・Usage の窓に Agents のボタンが無い', () => {
	for (const dir of ['agents', 'usage']) {
		test(`src/routes/${dir}/ の import の木に TitleBar.svelte が無く、Agents のボタンの掴み手・名前・アイコンを書くファイルも無い`, () => {
			const tree = importTree(dir);
			const rels = [...tree.keys()].map((f) => f.slice(REPO_ROOT.length + 1));
			expect(rels.some((r) => r === `src/routes/${dir}/+page.svelte`), `src/routes/${dir}/+page.svelte を読めること`).toBe(true);
			expect(rels.filter((r) => r.endsWith('components/layout/TitleBar.svelte'))).toEqual([]);
			const offenders = [...tree.entries()]
				.filter(([, text]) => /title-bar-agents|Show Agents|#i-agents|name="agents"/.test(stripComments(text)))
				.map(([f]) => f.slice(REPO_ROOT.length + 1));
			expect(offenders).toEqual([]);
		});
	}

	test('文書の窓の +page.svelte の <TitleBar はちょうど 1 つ(Agents のボタンは TitleBar を使う文書の窓だけ)', () => {
		const page = stripComments(readFileSync(SPRITE_PAGE, 'utf-8'));
		expect(page.match(/<TitleBar(?=[\s/>])/g) ?? []).toHaveLength(1);
	});

	test('TitleBar.svelte の import は相対パス・$lib/・svelte だけ(新しいパッケージを読まない)', () => {
		const src = stripComments(readFileSync(TITLE_BAR, 'utf-8'));
		const specs = [...src.matchAll(/(?:from\s+|import\s+)['"]([^'"]+)['"]/g)].map((m) => m[1]);
		expect(specs.length).toBeGreaterThan(0);
		expect(specs.filter((s) => !(s.startsWith('.') || s.startsWith('$lib/') || s === 'svelte' || s.startsWith('svelte/')))).toEqual([]);
	});
});
