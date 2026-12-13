/**
 * Issue #995(2026-12-11・要件101 の試用)の受け入れテスト — 波形のズームの「全体を表示」のアイコン `i-fit` の字形
 * (ソース検査・unit プロジェクト)
 *
 * 症状(由谷の試用): 波形のズームの「全体を表示」(`Reset Waveform Zoom`)のアイコン(`i-fit`=四隅のかぎ)が、
 * 何のボタンか分かりにくい。波形は時間軸(横)だけを伸び縮みさせるので、横向きの両矢印(↔)にする。
 *
 * ## 決めたこと(Issue #995・オーケストレーター 2026-12-11)
 * - `i-fit` の字形を横向きの両矢印(↔)にする。id は `i-fit` のまま・viewBox は 24×24・線(stroke)のアイコン
 *   (ほかの線のアイコン `i-volume` などと同じ流儀=`<path>` で描き、塗りの属性を持たない)
 * - symbol の定義は sprite(`src/routes/+page.svelte`)と正本のモック(`docs/review/ui-mock.html`)の 2 か所にあり、両方を同じ字形にする
 * - 名前(`Reset Waveform Zoom`)・働き・置き場は変えない
 *
 * ## 判定するもの(sprite とモックのそれぞれについて)
 * 1. `i-fit` がちょうど 1 つあり、viewBox="0 0 24 24"
 * 2. 字形が横向きの両矢印。**字面(d の文字列)でなく形で決める**: `<path>` の d を絶対座標の線分に展開して
 *    (読むのは M/m・L/l・H/h・V/v・Z/z。円弧 A・曲線 C/S/Q/T が出たら赤)、
 *    - 軸: 水平の線分で、左端 x≤6・右端 x≥18 のものがちょうど 1 本。その y は 10〜14
 *    - 左の矢じり: 軸の左端を頂点に、右上(y が軸より小さい側)と右下(大きい側)へ伸びる線分がある。対称でなくてよい
 *    - 右の矢じり: その鏡写し(軸の右端を頂点に、左上と左下へ)
 *    - 縦だけの線分(四隅のかぎの縦の辺)が無い
 *    - 軸 1 本と矢じり 4 本のほかに線が無い
 *    - 線のアイコン: 中身は `<path>` だけで、fill の塗り(`fill="currentColor"` など)と `stroke="none"` が無い
 * 3. Issue #995 の前の字形(四隅のかぎ。角が円弧 A)では赤になる(下の「判定の道具の確かめ」で、前の字形を見本にして固定する)
 *
 * sprite とモックの中身が同じこと・id が重複しないこと・sprite が 1 か所であることは、既存の
 * `media-controls-source.req101.acceptance.test.ts`(AC-101-6)と `ui-invariants-stage2.acceptance.test.ts` が見る(どちらも無改変)。
 * ボタンが `#i-fit` を参照することは `src/components/media-controls.req101.wiring.test.ts`(無改変)が見る。
 *
 * ## 実装が満たす形(例。座標は変えてよい)
 * ```html
 * <symbol id="i-fit" viewBox="0 0 24 24"><path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/></symbol>
 * ```
 *
 * ## 実装前の見立て(赤の理由)
 * sprite とモックの `i-fit` が四隅のかぎのまま(d に円弧 A がある)なので、線分に展開できず、
 * 「d は直線だけ」「軸」「左の矢じり」「右の矢じり」「縦だけの線分が無い」「ほかに線が無い」の 6 件 × 2 か所=12 件が赤。
 * 「ちょうど 1 つ・viewBox」と「線のアイコン」の 2 件 × 2 か所は実装の前から緑(壊さないことの確認)。
 * 「判定の道具の確かめ」は見本の字形だけを見るので、実装の前から緑(道具が両矢印を通し、四隅のかぎを落とすことの固定)。
 *
 * ## 判断の記録(test-writer 2026-12-11)
 * 1. 中身は `<path>` だけとした(`<line>`・`<polyline>` は読まない)。sprite とモックのどちらにも `<line>`・`<polyline>` は無く、
 *    線のアイコンはすべて `<path>` で描かれているため(「ほかの symbol と同じ流儀」)
 * 2. 軸の「ちょうど 1 本」は、描かれる線で数える: 同じ y で端が接するか重なる水平の線分は 1 本につなぐ
 *    (`M12 12H4…M12 12h8` のように 2 つに分けて書いても同じ形なので通す)。間のあいた線分(破線)はつながない
 * 3. 「軸 1 本と矢じり 4 本のほかに線が無い」を足した。指示の一覧には無いが、両矢印に別の線(上下の棒など)を足した字形は
 *    「横向きの両矢印」ではないため。矢じりは頂点ごとに上 1 本・下 1 本
 * 4. 矢じりの線分は、頂点から内側へ伸び、軸の中点を越えないものとした(越える線は両矢印の矢じりではないため)
 * 5. 点はすべて viewBox(0〜24)の中とした(symbol は viewBox の外を描かないため)
 * 6. 固定しないもの(実装が決めてよい): 座標の細かな値・矢じりの大きさと角度・対称かどうか・path の分け方と書く順・
 *    絶対座標か相対座標か・`stroke-width` などの線の太さの上書き
 * 7. 見た目の分かりやすさ(何のボタンか分かるか)は機械で判定しない。開発版の試用で確かめる
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const SPRITE_PAGE = resolve(REPO_ROOT, 'src/routes/+page.svelte');
const MOCK_HTML = resolve(REPO_ROOT, 'docs/review/ui-mock.html');

/** `i-fit` の定義がある 2 か所。 */
const SOURCES = [
	{ label: 'sprite(src/routes/+page.svelte)', path: SPRITE_PAGE },
	{ label: '正本のモック(docs/review/ui-mock.html)', path: MOCK_HTML },
] as const;

/** 座標を比べるときの許し(相対座標の足し算の誤差)。 */
const EPS = 1e-6;
/** viewBox(0 0 24 24)の端。 */
const VIEW_MIN = 0;
const VIEW_MAX = 24;
/** 軸(横の線)の取り決め: 左端 x≤6・右端 x≥18・y は 10〜14。 */
const AXIS_LEFT_MAX = 6;
const AXIS_RIGHT_MIN = 18;
const AXIS_Y_MIN = 10;
const AXIS_Y_MAX = 14;

// ---------------------------------------------------------------------------
// helpers(symbol の読み取り)
// ---------------------------------------------------------------------------

type IconSymbol = { id: string; attrs: string; inner: string };

function symbolsIn(text: string): IconSymbol[] {
	return [...text.matchAll(/<symbol\s+id="(i-[\w-]+)"([^>]*)>([\s\S]*?)<\/symbol>/g)].map((m) => ({
		id: m[1],
		attrs: m[2],
		inner: m[3].replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim(),
	}));
}

function fitSymbols(path: string): IconSymbol[] {
	return symbolsIn(readFileSync(path, 'utf8')).filter((s) => s.id === 'i-fit');
}

// ---------------------------------------------------------------------------
// helpers(path の d → 絶対座標の線分)
// ---------------------------------------------------------------------------

type Point = { x: number; y: number };
type Segment = { a: Point; b: Point };
type Span = { y: number; x1: number; x2: number };

/** d の字句(コマンドの 1 字か、数)。 */
const D_TOKEN = /[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
/** 線分に展開するコマンド(大文字にしたもの)。これ以外(円弧 A・曲線 C/S/Q/T)は読まない。 */
const STRAIGHT_COMMANDS = 'MLHVZ';

function round6(n: number): number {
	return Math.round(n * 1e6) / 1e6;
}

function near(a: number, b: number): boolean {
	return Math.abs(a - b) <= EPS;
}

function samePoint(p: Point, q: Point): boolean {
	return near(p.x, q.x) && near(p.y, q.y);
}

function isHorizontal(s: Segment): boolean {
	return near(s.a.y, s.b.y) && !near(s.a.x, s.b.x);
}

function isVertical(s: Segment): boolean {
	return near(s.a.x, s.b.x) && !near(s.a.y, s.b.y);
}

function fmtPoint(p: Point): string {
	return `(${p.x},${p.y})`;
}

function fmtSegment(s: Segment): string {
	return `${fmtPoint(s.a)}→${fmtPoint(s.b)}`;
}

/**
 * path の d を絶対座標の線分に展開する。読むのは M/m・L/l・H/h・V/v・Z/z だけ。
 * ほかのコマンド(円弧 A・曲線 C/S/Q/T)・読めない字・数の不足があれば投げる。
 */
function segmentsOfPath(d: string): Segment[] {
	const junk = d.replace(D_TOKEN, '').replace(/[\s,]+/g, '');
	if (junk !== '') throw new Error(`d に読めない字がある(${junk})`);
	const tokens: string[] = d.match(D_TOKEN) ?? [];
	const isCommand = (t: string | undefined): boolean => t !== undefined && /^[a-zA-Z]$/.test(t);

	const segments: Segment[] = [];
	let cur: Point = { x: 0, y: 0 };
	let start: Point = cur;
	let moved = false;
	let cmd = '';
	let i = 0;

	const take = (): number => {
		const t = tokens[i];
		if (t === undefined || isCommand(t)) throw new Error(`コマンド ${cmd} の数が足りない`);
		i += 1;
		return Number(t);
	};
	const point = (x: number, y: number): Point => ({ x: round6(x), y: round6(y) });
	const lineTo = (to: Point): void => {
		segments.push({ a: cur, b: to });
		cur = to;
	};

	while (i < tokens.length) {
		if (isCommand(tokens[i])) {
			cmd = tokens[i];
			i += 1;
			if (!STRAIGHT_COMMANDS.includes(cmd.toUpperCase())) {
				throw new Error(
					`直線でないコマンド ${cmd} がある(読むのは M/L/H/V/Z だけ。円弧 A・曲線 C/S/Q/T は線分に展開しない)`,
				);
			}
			if (cmd.toUpperCase() === 'Z') {
				if (!samePoint(cur, start)) lineTo(start);
				continue;
			}
		} else if (cmd === '') {
			throw new Error('d がコマンドで始まっていない');
		} else if (cmd.toUpperCase() === 'Z') {
			throw new Error('Z の後ろに数がある');
		} else if (cmd === 'M') {
			cmd = 'L'; // M の後ろに続く座標は L として読む(SVG の決まり)
		} else if (cmd === 'm') {
			cmd = 'l';
		}

		const relative = cmd === cmd.toLowerCase();
		const kind = cmd.toUpperCase();
		if (kind !== 'M' && !moved) throw new Error('d が M で始まっていない');
		if (kind === 'M') {
			const x = take();
			const y = take();
			cur = relative ? point(cur.x + x, cur.y + y) : point(x, y);
			start = cur;
			moved = true;
		} else if (kind === 'L') {
			const x = take();
			const y = take();
			lineTo(relative ? point(cur.x + x, cur.y + y) : point(x, y));
		} else if (kind === 'H') {
			const x = take();
			lineTo(point(relative ? cur.x + x : x, cur.y));
		} else {
			const y = take();
			lineTo(point(cur.x, relative ? cur.y + y : y));
		}
	}
	return segments;
}

/**
 * 水平の線分を、同じ y で端が接するか重なるものどうしつないで返す
 * (書き方でなく、描かれる線で数える。間のあいた線分はつながない)。
 */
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

// ---------------------------------------------------------------------------
// helpers(字形の判定)
// ---------------------------------------------------------------------------

/** 判定の観点。観点ごとに、合わない点の説明を集める(空なら合っている)。 */
const ASPECTS = ['stroke', 'lines', 'axis', 'leftHead', 'rightHead', 'vertical', 'extra'] as const;
type Aspect = (typeof ASPECTS)[number];
/**
 * - stroke: 線のアイコンの流儀(中身は `<path>` だけ・fill の塗りと stroke="none" が無い)
 * - lines: d は直線だけ(M/L/H/V/Z)で、点はすべて viewBox の中
 * - axis: 軸(左端 x≤6・右端 x≥18 の水平の線分がちょうど 1 本・y は 10〜14)
 * - leftHead / rightHead: 左右の矢じり(軸の端を頂点に、内側の上と下へ伸びる線分)
 * - vertical: 縦だけの線分が無い
 * - extra: 軸 1 本と矢じり 4 本のほかに線が無い
 */
type Report = Record<Aspect, string[]>;

function emptyReport(): Report {
	return { stroke: [], lines: [], axis: [], leftHead: [], rightHead: [], vertical: [], extra: [] };
}

/** 合わない点のある観点(ASPECTS の順)。 */
function redAspects(report: Report): Aspect[] {
	return ASPECTS.filter((k) => report[k].length > 0);
}

/**
 * symbol の中身(`inner`)と開始タグの属性(`attrs`)を見て、横向きの両矢印かを観点ごとに判定する。
 * 投げない(読めない d も説明にして返す)。
 */
function inspectGlyph(inner: string, attrs = ''): Report {
	const report = emptyReport();

	// --- 線のアイコンの流儀 ---
	const pathTag = /<path\b([^>]*?)\/?>(?:\s*<\/path>)?/g;
	const paths = [...inner.matchAll(pathTag)].map((m) => m[1]);
	const others = inner.replace(pathTag, '').trim();
	if (paths.length === 0) report.stroke.push('<path> が無い');
	if (others !== '') report.stroke.push(`<path> でない中身がある: ${others}`);
	const markup = `${attrs} ${inner}`;
	for (const m of markup.matchAll(/\bfill\s*[=:]\s*["']?\s*([^"';\s>]+)/g)) {
		if (m[1] !== 'none') report.stroke.push(`fill="${m[1]}"(塗り)がある`);
	}
	if (/\bstroke\s*[=:]\s*["']?\s*none\b/.test(markup)) report.stroke.push('stroke="none"(線を消している)がある');

	// --- d を線分に展開する ---
	// ここまでに report.lines へ積むのは「読めない」理由だけ(viewBox の外の点はこの後で見る)。
	const segments: Segment[] = [];
	if (paths.length === 0) report.lines.push('<path> が無いので d を読めない');
	for (const pathAttrs of paths) {
		const d = /(?:^|\s)d\s*=\s*"([^"]*)"/.exec(pathAttrs);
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
	if (report.lines.length > 0) {
		const why = `線分に展開できないので判定できない(${report.lines[0]})`;
		for (const k of ['axis', 'leftHead', 'rightHead', 'vertical', 'extra'] as const) report[k].push(why);
		return report;
	}
	const outside = segments
		.flatMap((s) => [s.a, s.b])
		.filter((p) => p.x < VIEW_MIN - EPS || p.x > VIEW_MAX + EPS || p.y < VIEW_MIN - EPS || p.y > VIEW_MAX + EPS);
	if (outside.length > 0) {
		report.lines.push(`viewBox(0〜24)の外の点がある: ${[...new Set(outside.map(fmtPoint))].join(' ')}`);
	}

	// --- 縦だけの線分 ---
	report.vertical.push(...segments.filter(isVertical).map((s) => `縦だけの線分 ${fmtSegment(s)}`));

	// --- 軸 ---
	const spans = horizontalSpans(segments);
	const long = spans.filter((s) => s.x1 <= AXIS_LEFT_MAX + EPS && s.x2 >= AXIS_RIGHT_MIN - EPS);
	if (long.length !== 1) {
		const listed = spans.map((s) => `y=${s.y} x=${s.x1}〜${s.x2}`).join(' / ') || 'なし';
		report.axis.push(
			`左端 x≤${AXIS_LEFT_MAX}・右端 x≥${AXIS_RIGHT_MIN} の水平の線分が ${long.length} 本(ちょうど 1 本であること)。水平の線分: ${listed}`,
		);
		const why = '軸が決まらないので判定できない';
		report.leftHead.push(why);
		report.rightHead.push(why);
		report.extra.push(why);
		return report;
	}
	const axis = long[0];
	if (axis.y < AXIS_Y_MIN - EPS || axis.y > AXIS_Y_MAX + EPS) {
		report.axis.push(`軸の y が ${axis.y}(${AXIS_Y_MIN}〜${AXIS_Y_MAX} であること)`);
	}

	// --- 矢じり(軸の端を頂点に、内側の上と下へ)と、ほかの線 ---
	const half = (axis.x2 - axis.x1) / 2;
	const used = new Set<Segment>(
		segments.filter(
			(s) =>
				isHorizontal(s) &&
				near(s.a.y, axis.y) &&
				Math.min(s.a.x, s.b.x) >= axis.x1 - EPS &&
				Math.max(s.a.x, s.b.x) <= axis.x2 + EPS,
		),
	);
	const heads = [
		{ key: 'leftHead', name: '左の矢じり', tip: { x: axis.x1, y: axis.y }, dir: 1, inward: '右' },
		{ key: 'rightHead', name: '右の矢じり', tip: { x: axis.x2, y: axis.y }, dir: -1, inward: '左' },
	] as const;
	for (const h of heads) {
		const up: Segment[] = [];
		const down: Segment[] = [];
		for (const s of segments) {
			const far = samePoint(s.a, h.tip) ? s.b : samePoint(s.b, h.tip) ? s.a : null;
			if (!far) continue;
			// 頂点から内側へ伸び、軸の中点を越えないものだけを矢じりの線分と数える。
			const reach = (far.x - h.tip.x) * h.dir;
			if (reach <= EPS || reach >= half - EPS) continue;
			if (far.y < axis.y - EPS) up.push(s);
			else if (far.y > axis.y + EPS) down.push(s);
		}
		if (up.length === 0) {
			report[h.key].push(`頂点 ${fmtPoint(h.tip)} から${h.inward}上(y が軸より小さい側)へ伸びる線分が無い`);
		}
		if (down.length === 0) {
			report[h.key].push(`頂点 ${fmtPoint(h.tip)} から${h.inward}下(y が軸より大きい側)へ伸びる線分が無い`);
		}
		if (up.length > 1) report.extra.push(`${h.name}の${h.inward}上への線分が ${up.length} 本ある(1 本であること)`);
		if (down.length > 1) report.extra.push(`${h.name}の${h.inward}下への線分が ${down.length} 本ある(1 本であること)`);
		for (const s of [...up, ...down]) used.add(s);
	}
	report.extra.push(...segments.filter((s) => !used.has(s)).map((s) => `軸でも矢じりでもない線分 ${fmtSegment(s)}`));
	return report;
}

/** そのファイルの `i-fit`(ちょうど 1 つであること)を判定する。 */
function fitReport(path: string): Report {
	const found = fitSymbols(path);
	expect(found, 'i-fit の個数').toHaveLength(1);
	return inspectGlyph(found[0].inner, found[0].attrs);
}

// ---------------------------------------------------------------------------
// 判定の道具の確かめ(見本の字形)— 道具が横向きの両矢印を通し、四隅のかぎを落とすこと
// ---------------------------------------------------------------------------

/** Issue #995 の前の字形(四隅のかぎ。角は円弧 A)。 */
const OLD_CORNER_BRACKETS =
	'<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>';

/** 横向きの両矢印として通す見本(書き方と座標の違い)。 */
const ACCEPTED: ReadonlyArray<{ label: string; inner: string }> = [
	{ label: '実装の予定の字形(相対座標)', inner: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>' },
	{
		label: '絶対座標・コンマ区切り・M の後ろに続く座標',
		inner: '<path d="M4,12 H20 M8,8 4,12 8,16 M16,8 L20,12 L16,16"/>',
	},
	{ label: '矢じりから書き始めて m で動く書き方', inner: '<path d="M8 8l-4 4 4 4m-4-4h16m-4-4l4 4-4 4"/>' },
	{
		label: 'path を 3 つに分ける・小数・対称でない矢じり',
		inner: '<path d="M3.5 12.5H20.5"/><path d="M7.5 9L3.5 12.5l3 4"/><path d="M17 8.5l3.5 4-4 3.5"/>',
	},
	{
		label: '軸を 2 つに分けて書く(端が接する水平の線分は 1 本と数える)',
		inner: '<path d="M12 12H4M8 8l-4 4 4 4M12 12h8M16 8l4 4-4 4"/>',
	},
];

/** 横向きの両矢印でない見本と、赤になる観点(ASPECTS の順)。 */
const REJECTED: ReadonlyArray<{ label: string; inner: string; red: Aspect[] }> = [
	{
		label: 'Issue #995 の前の字形=四隅のかぎ(角が円弧 A)',
		inner: OLD_CORNER_BRACKETS,
		red: ['lines', 'axis', 'leftHead', 'rightHead', 'vertical', 'extra'],
	},
	{
		label: '四隅のかぎの角を直線にしたもの(円弧なし)',
		inner: '<path d="M4 9V4H9M15 4h5V9M20 15v5H15M9 20H4V15"/>',
		red: ['axis', 'leftHead', 'rightHead', 'vertical', 'extra'],
	},
	{
		label: '縦向きの両矢印(↕)',
		inner: '<path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4"/>',
		red: ['axis', 'leftHead', 'rightHead', 'vertical', 'extra'],
	},
	{ label: '右向きだけの矢印(→)', inner: '<path d="M4 12h16M16 8l4 4-4 4"/>', red: ['leftHead'] },
	{ label: '左向きだけの矢印(←)', inner: '<path d="M4 12h16M8 8l-4 4 4 4"/>', red: ['rightHead'] },
	{
		label: '矢じりが外を向く(>—<)',
		inner: '<path d="M6 12h12M2 8l4 4-4 4M22 8l-4 4 4 4"/>',
		red: ['leftHead', 'rightHead', 'extra'],
	},
	{
		label: '軸が短い(x=8〜16)',
		inner: '<path d="M8 12h8M11 9l-3 3 3 3M13 9l3 3-3 3"/>',
		red: ['axis', 'leftHead', 'rightHead', 'extra'],
	},
	{ label: '軸が中央にない(y=6)', inner: '<path d="M4 6h16M7 3l-3 3 3 3M17 3l3 3-3 3"/>', red: ['axis'] },
	{
		label: '軸が破線(間のあいた水平の線分はつながない)',
		inner: '<path d="M4 12h4M10 12h4M16 12h4M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
		red: ['axis', 'leftHead', 'rightHead', 'extra'],
	},
	{
		label: '塗りの両矢印(fill="currentColor" stroke="none")',
		inner: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4" fill="currentColor" stroke="none"/>',
		red: ['stroke'],
	},
	{
		label: '両矢印の両端に縦の棒がある',
		inner: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4M4 6v12M20 6v12"/>',
		red: ['vertical', 'extra'],
	},
	{
		label: '両矢印のほかに短い横の線がある',
		inner: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4M9 5h6"/>',
		red: ['extra'],
	},
	{
		label: '軸が曲線(Q)',
		inner: '<path d="M4 12q8-4 16 0M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
		red: ['lines', 'axis', 'leftHead', 'rightHead', 'vertical', 'extra'],
	},
	{
		label: 'viewBox(0〜24)の外にはみ出す',
		inner: '<path d="M-2 12h28M2 8l-4 4 4 4M22 8l4 4-4 4"/>',
		red: ['lines'],
	},
];

describe('Issue #995 判定の道具の確かめ: 横向きの両矢印だけを通す(見本の字形。実装の前から緑)', () => {
	for (const s of ACCEPTED) {
		test(`通す: ${s.label}`, () => {
			expect(inspectGlyph(s.inner, ' viewBox="0 0 24 24"')).toEqual(emptyReport());
		});
	}

	for (const s of REJECTED) {
		test(`落とす: ${s.label} → ${s.red.join('・')}`, () => {
			expect(redAspects(inspectGlyph(s.inner, ' viewBox="0 0 24 24"'))).toEqual(s.red);
		});
	}

	test('Issue #995 の前の字形(四隅のかぎ)は、円弧 A があるので線分に展開できず赤になる', () => {
		const report = inspectGlyph(OLD_CORNER_BRACKETS, ' viewBox="0 0 24 24"');
		expect(report.lines.join('\n')).toContain('直線でないコマンド A');
		expect(report.stroke, '四隅のかぎも線のアイコン(塗りではない)').toEqual([]);
	});

	test('線のアイコンの流儀の見本: i-volume(線)の中身は通り、i-play(塗り)の中身は通らない', () => {
		const volume =
			'<path d="M4 9.5v5h3.5l5 4v-13l-5 4z"/><path d="M16 9.5a3.5 3.5 0 0 1 0 5M18.5 7a7 7 0 0 1 0 10"/>';
		const play =
			'<path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L9.2 4.5A.8.8 0 0 0 8 5.2z" fill="currentColor" stroke="none"/>';
		expect(inspectGlyph(volume).stroke).toEqual([]);
		expect(inspectGlyph(play).stroke).not.toEqual([]);
	});

	test('d の読み方: 相対座標と絶対座標・H/V・Z を絶対座標の線分に展開する', () => {
		expect(segmentsOfPath('M2 3h4v5H1V4z').map(fmtSegment)).toEqual([
			'(2,3)→(6,3)',
			'(6,3)→(6,8)',
			'(6,8)→(1,8)',
			'(1,8)→(1,4)',
			'(1,4)→(2,3)',
		]);
		expect(segmentsOfPath('M8 8l-4 4 4 4').map(fmtSegment)).toEqual(['(8,8)→(4,12)', '(4,12)→(8,16)']);
		expect(segmentsOfPath('M.5.5l1.5.5').map(fmtSegment)).toEqual(['(0.5,0.5)→(2,1)']);
	});

	test.each(['A', 'a', 'C', 'c', 'S', 's', 'Q', 'q', 'T', 't'])('d の読み方: コマンド %s は線分に展開しない(投げる)', (c) => {
		expect(() => segmentsOfPath(`M4 12${c}1 1 0 0 1 2 2`)).toThrow(`直線でないコマンド ${c}`);
	});
});

// ---------------------------------------------------------------------------
// Issue #995 — sprite とモックの i-fit は横向きの両矢印
// ---------------------------------------------------------------------------

for (const src of SOURCES) {
	describe(`Issue #995 ${src.label}: i-fit の字形は横向きの両矢印(↔)`, () => {
		test('i-fit がちょうど 1 つあり、viewBox="0 0 24 24"(実装の前から緑=壊さないことの確認)', () => {
			const found = fitSymbols(src.path);
			expect(found, 'i-fit の個数').toHaveLength(1);
			expect(found[0].attrs, 'i-fit の viewBox').toMatch(/viewBox="0 0 24 24"/);
		});

		test('線のアイコン: 中身は <path> だけで、fill の塗りと stroke="none" が無い(i-volume と同じ流儀。実装の前から緑=壊さないことの確認)', () => {
			expect(fitReport(src.path).stroke).toEqual([]);
		});

		test('path の d は直線だけ(M/L/H/V/Z。円弧 A・曲線 C/S/Q/T が無い)で、点はすべて viewBox(0〜24)の中', () => {
			expect(fitReport(src.path).lines).toEqual([]);
		});

		test('軸: 左端 x≤6・右端 x≥18 の水平の線分がちょうど 1 本あり、その y は 10〜14', () => {
			expect(fitReport(src.path).axis).toEqual([]);
		});

		test('左の矢じり: 軸の左端を頂点に、右上と右下へ伸びる線分がある', () => {
			expect(fitReport(src.path).leftHead).toEqual([]);
		});

		test('右の矢じり: 軸の右端を頂点に、左上と左下へ伸びる線分がある', () => {
			expect(fitReport(src.path).rightHead).toEqual([]);
		});

		test('縦だけの線分(四隅のかぎの縦の辺)が無い', () => {
			expect(fitReport(src.path).vertical).toEqual([]);
		});

		test('軸 1 本と矢じり 4 本のほかに線が無い', () => {
			expect(fitReport(src.path).extra).toEqual([]);
		});
	});
}
