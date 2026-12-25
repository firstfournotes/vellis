/**
 * 要件107 の受け入れテスト(docs/requirements/req-107.md)— `+page.svelte` と `MainArea.svelte` のつなぎ(ソース走査・unit
 * プロジェクト。AC-107-3・4・5・6 のページ側の配線)。純関数と時計は `ssh-title.req107.acceptance.test.ts`。
 *
 * ## 配線に求める契約(オーケストレーターの確定 2026-12-12。変数名などの細部は決め打ちしない)
 * - ページが見る仕組み(`createSshStatusPoller`)を持つ。deps は `query`・`onHosts`・`isVisible`。`query` は
 *   `invoke(SSH_STATUS_COMMAND, { focused })`(か `invoke('terminal_ssh_status', { focused })`)。渡すのは `focused`
 *   (セッションの番号)だけ(契約4 の 2)
 * - 見え方: `isVisible` は窓が見えているか(`document.visibilityState` / `document.hidden` / `isMinimized()` など)を読み、
 *   見え方が変わったら `.visibilityChanged()` を呼ぶ。止めるところで `.stop()`
 * - フォーカスのタブ= `workspace.activeTabId` のセッションの番号(Dashboard=`rootPicker.open` の間は null)を `.focusChanged(…)`
 *   で知らせる。`$effect` の中か、`$effect` から呼ばれる `function` の中で呼び、その `$effect` は `terminalSessionsVersion` を
 *   読む(タブのセッションが後から決まっても知らせ直す。要件94 の announceShownTerminal と同じ作り)
 * - タブ id → ホストは `sshHostsByTab(terminalSessions, …)` で作り、`<MainArea sshHosts={…}>` に渡す。MainArea は
 *   `tabLabels(Object.values(ws.tabs), sshHosts)` で使う
 * - タイトルバーの帯の `title=` は `windowTitleWithSsh(windowTitleFor(…windowState.root…), <フォーカスのタブのホスト>)`。
 *   `windowTitleFor(` と `windowState.root` を含んだまま(title-bar.page-wiring.acceptance.test.ts の不変)
 * - 窓の名前はページから変えない(`setTitle(` を呼ばない=契約3 の 2。Rust が変える)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE_PATH = resolve(__dirname, '../../routes/+page.svelte');
const MAIN_AREA_PATH = resolve(__dirname, '../../components/layout/MainArea.svelte');

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

const page = () => withoutComments(readFileSync(PAGE_PATH, 'utf-8'));
const mainArea = () => withoutComments(readFileSync(MAIN_AREA_PATH, 'utf-8'));

/** `<Name …>` の開始タグを全部(`<NameX` は除く)。属性の `{…}` の中の `>` でタグを切らないよう波括弧の深さを数える。 */
function openingTags(src: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`<${name}(?=[\\s/>])`, 'g');
	for (const m of src.matchAll(re)) {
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

/** 開始タグの `name={…}` / `name="…"` の値(無ければ null)。`{name}` の省略形は name を返す。 */
function attrValue(tag: string, name: string): string | null {
	if (new RegExp(`(?:^|\\s)\\{\\s*${name}\\s*\\}`).test(tag)) return name;
	const m = tag.match(new RegExp(`(?:^|\\s)${name}=(\\{|")`));
	if (!m || m.index === undefined) return null;
	const start = m.index + m[0].length;
	if (m[1] === '"') return tag.slice(start, tag.indexOf('"', start));
	let depth = 1;
	for (let i = start; i < tag.length; i++) {
		if (tag[i] === '{') depth++;
		else if (tag[i] === '}') {
			depth--;
			if (depth === 0) return tag.slice(start, i);
		}
	}
	return null;
}

/** `open` の位置のかっこ(`(` / `{`)に対応する閉じの位置。 */
function matchingClose(src: string, open: number): number {
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '(' || c === '{' || c === '[') depth++;
		else if (c === ')' || c === '}' || c === ']') {
			depth--;
			if (depth === 0) return i;
		}
	}
	return src.length;
}

/** `$effect(` の本体(かっこの中)を全部。 */
function effects(src: string): Array<{ start: number; end: number; text: string }> {
	const out: Array<{ start: number; end: number; text: string }> = [];
	for (const m of src.matchAll(/\$effect\(/g)) {
		const open = (m.index ?? 0) + '$effect'.length;
		const end = matchingClose(src, open);
		out.push({ start: m.index ?? 0, end, text: src.slice(open, end + 1) });
	}
	return out;
}

/** `function name(…) {…}` の宣言を全部。 */
function functions(src: string): Array<{ name: string; start: number; end: number; text: string }> {
	const out: Array<{ name: string; start: number; end: number; text: string }> = [];
	for (const m of src.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
		const start = m.index ?? 0;
		const params = start + m[0].length - 1;
		const brace = src.indexOf('{', matchingClose(src, params));
		if (brace < 0) continue;
		const end = matchingClose(src, brace);
		out.push({ name: m[1], start, end, text: src.slice(start, end + 1) });
	}
	return out;
}

const STATUS_INVOKE = /invoke(?:<[^>]*>)?\(\s*(?:SSH_STATUS_COMMAND|'terminal_ssh_status'|"terminal_ssh_status")/g;

describe('AC-107-5・6: ページが見る仕組みを持ち、Rust に渡すのはセッションの番号だけ', () => {
	test('ssh-title から createSshStatusPoller・windowTitleWithSsh・sshHostsByTab を import する', () => {
		const src = page();
		const imports = [...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\$lib\/layout\/ssh-title'/g)].map((m) => m[1]).join(',');
		for (const name of ['createSshStatusPoller', 'windowTitleWithSsh', 'sshHostsByTab']) {
			expect(imports, `+page.svelte imports ${name} from '$lib/layout/ssh-title'`).toMatch(new RegExp(`\\b${name}\\b`));
		}
	});

	test('terminal_ssh_status を呼ぶのはページで、引数は `{ focused }` だけ(パス・引数・文字列を渡さない)', () => {
		const src = page();
		const calls = [...src.matchAll(STATUS_INVOKE)];
		expect(calls.length, '+page.svelte invokes terminal_ssh_status').toBeGreaterThanOrEqual(1);
		for (const m of calls) {
			const rest = src.slice(m.index ?? 0, (m.index ?? 0) + 200);
			expect(rest, `the arguments are { focused } only: ${rest}`).toMatch(
				/^invoke(?:<[^>]*>)?\(\s*(?:SSH_STATUS_COMMAND|'terminal_ssh_status'|"terminal_ssh_status")\s*,\s*\{\s*focused(?:\s*:\s*[\w$.]+)?\s*\}\s*\)/
			);
		}
		if (/\bSSH_STATUS_COMMAND\b/.test(src.replace(/import[^;]*;/g, ''))) {
			expect(src).toMatch(/import\s*\{[^}]*\bSSH_STATUS_COMMAND\b[^}]*\}\s*from\s*'\$lib\/layout\/ssh-title'/);
		}
		expect([...mainArea().matchAll(STATUS_INVOKE)], 'MainArea does not ask Rust itself').toHaveLength(0);
	});

	test('createSshStatusPoller に query・onHosts・isVisible を渡す。見え方は窓が見えているかを読む', () => {
		const src = page();
		const at = src.indexOf('createSshStatusPoller(');
		expect(at, '+page.svelte calls createSshStatusPoller(…)').toBeGreaterThanOrEqual(0);
		const args = src.slice(at, matchingClose(src, at + 'createSshStatusPoller'.length) + 1);
		for (const dep of ['query', 'onHosts', 'isVisible']) {
			expect(args, `createSshStatusPoller gets ${dep}`).toMatch(new RegExp(`\\b${dep}\\b`));
		}
		expect(src, 'the visibility is read from the window (visibilityState / hidden / isMinimized)').toMatch(
			/document\.visibilityState|document\.hidden|\.isMinimized\(|\.isVisible\(\)/
		);
		expect(src, 'a change of the visibility is passed on').toMatch(/\.visibilityChanged\(\s*\)/);
		expect(src, 'the poller is started').toMatch(/\.start\(\s*\)/);
		expect(src, 'the poller is stopped (when the page goes away)').toMatch(/\.stop\(\s*\)/);
	});

	test('フォーカスのタブのセッションの番号(Dashboard の間は null)を focusChanged で知らせ、セッションが決まったときも知らせ直す', () => {
		const src = page();
		const calls = [...src.matchAll(/\.focusChanged\(/g)].map((m) => m.index ?? 0);
		expect(calls.length, '+page.svelte calls .focusChanged(…)').toBeGreaterThanOrEqual(1);
		const effs = effects(src);
		const fns = functions(src);
		const ok = calls.some((at) => {
			const eff = effs.find((e) => e.start < at && at < e.end);
			const fn = fns.filter((f) => f.start < at && at < f.end).sort((a, b) => b.start - a.start)[0];
			const inner = fn && (!eff || fn.start > eff.start) ? fn : undefined;
			const region = inner ? inner.text : eff ? eff.text : '';
			if (!/activeTabId|terminalSessions\.get\(/.test(region)) return false;
			if (!/rootPicker\.open|dashboard/i.test(region)) return false;
			if (inner) {
				// function の中なら、それを呼ぶ $effect が activeTabId・Dashboard・terminalSessionsVersion を読む。
				return effs.some(
					(e) =>
						new RegExp(`\\b${inner.name}\\(`).test(e.text) &&
						/terminalSessionsVersion/.test(e.text) &&
						/activeTabId/.test(e.text + region) &&
						/rootPicker\.open|dashboard/i.test(e.text + region)
				);
			}
			return /terminalSessionsVersion/.test(region);
		});
		expect(ok, 'focusChanged gets the session of workspace.activeTabId (null while rootPicker.open), re-sent when terminalSessionsVersion changes').toBe(
			true
		);
	});
});

// ---------------------------------------------------------------------------
// 仕上げの確かめ(19eabc28)で足したもの: タブの種類(/code-review の 3)・root の切り替え(reviewer の ④ 指摘1 (b))・
// Dashboard の間の帯(reviewer の N3)
// ---------------------------------------------------------------------------

/** ページの `const NAME = $derived(…)` / `$derived.by(…)` の中身と、`function NAME(…) {…}` の宣言(名前 → 本文)。 */
function pageDeclarations(src: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const m of src.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*\$derived(?:\.by)?(?:<[^>]*>)?\(/g)) {
		const open = (m.index ?? 0) + m[0].length - 1;
		out.set(m[1], src.slice(open, matchingClose(src, open) + 1));
	}
	for (const f of functions(src)) out.set(f.name, f.text);
	return out;
}

/**
 * `text` と、その中で使っているページの $derived・function の宣言(たどれるところまで・深さ 3)をつないだもの。
 * 判定に使う値が別の $derived や関数に分けて書かれていても、その中身まで見る(変数名を決め打ちしない)。
 */
function withDependencies(text: string, decls: Map<string, string>, depth = 3): string {
	const seen = new Set<string>();
	let frontier = text;
	let all = text;
	for (let d = 0; d < depth; d++) {
		let next = '';
		for (const [name, body] of decls) {
			if (seen.has(name)) continue;
			if (new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}\\b`).test(frontier)) {
				seen.add(name);
				next += `\n${body}`;
			}
		}
		if (!next) break;
		all += next;
		frontier = next;
	}
	return all;
}

/** タブの種類がターミナル(`kind === 'terminal'`。`!==` で外す形も)かを確かめている。 */
const CHECKS_TERMINAL_KIND = /\.kind\s*[!=]==?\s*['"]terminal['"]|['"]terminal['"]\s*[!=]==?\s*[\w$?.]*\.kind\b/;
/** 要件111 (m)・契約11: セッションのタブ(`kind === 'tmux'`)も同じ判定に入れている。 */
const CHECKS_TMUX_KIND = /\.kind\s*[!=]==?\s*['"]tmux['"]|['"]tmux['"]\s*[!=]==?\s*[\w$?.]*\.kind\b/;

/** focusChanged を呼ぶところ(関数の中ならその関数)と、それを走らせる $effect の組。 */
function focusChangedSites(src: string): Array<{ region: string; effect: string }> {
	const effs = effects(src);
	const fns = functions(src);
	const out: Array<{ region: string; effect: string }> = [];
	for (const m of src.matchAll(/\.focusChanged\(/g)) {
		const at = m.index ?? 0;
		const eff = effs.find((e) => e.start < at && at < e.end);
		const fn = fns.filter((f) => f.start < at && at < f.end).sort((a, b) => b.start - a.start)[0];
		const inner = fn && (!eff || fn.start > eff.start) ? fn : undefined;
		if (inner) {
			for (const e of effs) {
				if (new RegExp(`\\b${inner.name}\\(`).test(e.text)) out.push({ region: inner.text, effect: e.text });
			}
		} else if (eff) {
			out.push({ region: eff.text, effect: eff.text });
		}
	}
	return out;
}

describe('AC-107-4 契約3 の 1: 窓のタイトルの判定はターミナルのタブ(kind `terminal`)だけ・root を切り替えると知らせ直す', () => {
	// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (m)・契約11・AC-111-11): セッションのタブ(kind `tmux`)にも
	// 要件107 を当てる。前= kind `terminal` のときだけ(tmux のタブは null)・後= kind `terminal` か `tmux` のとき(claude-attach・Dashboard は null)。
	test('focusChanged に渡すセッションの番号は、表のタブが kind `terminal` か `tmux` のときだけ(claude-attach などのタブ・Dashboard の間は null)', () => {
		const src = page();
		const decls = pageDeclarations(src);
		const sites = focusChangedSites(src);
		expect(sites.length, 'focusChanged is called from a $effect (directly or through a function)').toBeGreaterThanOrEqual(1);
		const ok = sites.some(({ region, effect }) => {
			const text = withDependencies(`${effect}\n${region}`, decls);
			return CHECKS_TERMINAL_KIND.test(text) && CHECKS_TMUX_KIND.test(text) && /rootPicker\.open|dashboard/i.test(text);
		});
		expect(
			ok,
			"the session passed to focusChanged is the front tab's only when its kind is 'terminal' or 'tmux' (a claude-attach tab and the Dashboard pass null)"
		).toBe(true);
	});

	test('focusChanged を呼ぶ $effect は windowState.root を読む(root を切り替えたら、待たずに知らせ直す=契約3 の 3)', () => {
		const src = page();
		const sites = focusChangedSites(src);
		expect(sites.length).toBeGreaterThanOrEqual(1);
		expect(
			sites.some(({ effect }) => /\bwindowState\.root\b/.test(effect)),
			'the $effect that sends focusChanged reads windowState.root'
		).toBe(true);
	});
});

describe('AC-107-4 契約3 の 1・2: 帯の ssh の部分(フォーカスのタブのホスト)', () => {
	/** `<TitleBar title={windowTitleWithSsh(<名前>, <ホスト>)}>` の <ホスト> の式と、それがたどる宣言。 */
	function bandHost(): string {
		const src = page();
		const tags = openingTags(src, 'TitleBar');
		expect(tags).toHaveLength(1);
		const title = attrValue(tags[0], 'title');
		expect(title).not.toBeNull();
		const at = title!.indexOf('windowTitleWithSsh(');
		expect(at).toBeGreaterThanOrEqual(0);
		const open = at + 'windowTitleWithSsh'.length;
		const args = title!.slice(open + 1, matchingClose(title!, open));
		// トップレベルの `,` で 2 つに分ける。
		let depth = 0;
		let cut = -1;
		for (let i = 0; i < args.length; i++) {
			const c = args[i];
			if (c === '(' || c === '{' || c === '[') depth++;
			else if (c === ')' || c === '}' || c === ']') depth--;
			else if (c === ',' && depth === 0) {
				cut = i;
				break;
			}
		}
		expect(cut, 'windowTitleWithSsh(<the name>, <the focused host>)').toBeGreaterThan(0);
		const hostExpr = args.slice(cut + 1);
		return withDependencies(hostExpr, pageDeclarations(src));
	}

	// 要件111 ステージ1 で改めた(2026-12-18・根拠= 同上): 前= kind `terminal` のときだけ・後= kind `terminal` か `tmux` のとき。
	test('帯に足すホストは、表のタブが kind `terminal` か `tmux` のときだけ(claude-attach などのタブでは付けない)', () => {
		expect(bandHost(), "the band's ssh part is the front tab's host only when its kind is 'terminal' or 'tmux'").toMatch(CHECKS_TERMINAL_KIND);
		expect(bandHost(), "a session tab (kind 'tmux') counts too (要件111 (m))").toMatch(CHECKS_TMUX_KIND);
	});

	test('Dashboard(rootPicker.open)の間は帯に ssh の部分を付けない(フォーカスのホストが null)', () => {
		expect(bandHost(), "while the Dashboard is up (rootPicker.open) the band's focused host is null").toMatch(
			/rootPicker\.open\s*(?:\?\s*null|\|\|)|!\s*rootPicker\.open\s*&&|if\s*\(\s*rootPicker\.open\s*\)\s*return\s+null/
		);
	});
});

describe('AC-107-3: タブ id → ホストを作って MainArea に渡し、MainArea は tabLabels の 2 番目の引数に渡す', () => {
	test('ページは sshHostsByTab(terminalSessions, …) でタブ id → ホストを作る', () => {
		expect(page()).toMatch(/sshHostsByTab\(\s*terminalSessions\s*,/);
	});

	test('<MainArea …> に sshHosts を渡す', () => {
		const tags = openingTags(page(), 'MainArea');
		expect(tags).toHaveLength(1);
		expect(attrValue(tags[0], 'sshHosts'), '<MainArea sshHosts={…}>').not.toBeNull();
	});

	test('MainArea は sshHosts を props で受け、tabLabels(Object.values(ws.tabs), sshHosts) で使う', () => {
		const src = mainArea();
		const props = src.match(/let\s*\{([\s\S]*?)\}\s*:\s*\{[\s\S]*?\}\s*=\s*\$props\(\)/);
		expect(props, 'MainArea takes its props with let { … }: { … } = $props()').not.toBeNull();
		expect(props![1]).toMatch(/\bsshHosts\b/);
		expect(src).toMatch(/tabLabels\(\s*Object\.values\(\s*ws\.tabs\s*\)\s*,\s*sshHosts\s*\)/);
	});
});

describe('AC-107-4: 帯の文字は窓の名前と同じ(windowTitleWithSsh(windowTitleFor(…), …))・窓の名前は Rust が変える', () => {
	test('<TitleBar title={windowTitleWithSsh(windowTitleFor(…windowState.root…), …)}>', () => {
		const tags = openingTags(page(), 'TitleBar');
		expect(tags).toHaveLength(1);
		const title = attrValue(tags[0], 'title');
		expect(title).not.toBeNull();
		expect(title!).toMatch(/^\s*windowTitleWithSsh\(\s*windowTitleFor\(/);
		expect(title!).toMatch(/\bwindowState\.root\b/);
	});

	test('ページは窓の名前を変えない(setTitle を呼ばない=capability を足さない)', () => {
		expect(page()).not.toMatch(/\.setTitle\(/);
		expect(mainArea()).not.toMatch(/\.setTitle\(/);
	});
});
