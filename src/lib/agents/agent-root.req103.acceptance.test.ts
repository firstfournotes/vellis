/**
 * 要件103(Agents の窓でエージェントの行を押すと、その root の Vellis の窓を開く・そのセッションを Main Area に出す)周回2(Web の側)の
 * 受け入れテスト — 名前の一致・説明の文言の純関数・配線のソース走査(unit プロジェクト)。
 * 正本= docs/requirements/req-103.md 契約1・3・4・5(AC-103-2・4・5・6・7・8 の Web の部分)。Rust の側(周回1)は
 * src-tauri/tests/acceptance_req103.rs・acceptance_req103b.rs。
 * 振る舞いは同じ周回の 4 ファイルが見る:
 * - 部品: src/components/agents/AgentsWindowView.req103.wiring.test.ts(押したときの配線・説明の文言)
 * - Agents の窓のページ: src/components/agents/AgentsWindowPage.req103.wiring.test.ts(ページを JSDOM に載せて command を見る)
 * - 同じ関数: ./agent-panel-open.req103.acceptance.test.ts(答えで分ける所の値)
 * - パネル: src/components/AgentSessionsPanel.req103.wiring.test.ts(パネルのクリックが同じ関数を通る・1 行を出す口)
 * 承認済みの書き換え 1(AC-94-7)は src/components/agents/AgentsWindowView.req94.wiring.test.ts。
 *
 * ## 実装への約束(test-writer 2026-12-11 周回2。implementer はこれに従う。5 つのテストはこの形を前提にしている)
 *
 * ### 新しいファイル `src/lib/agents/agent-root.ts`(Rust の `src-tauri/src/agent_root.rs` の Web の側。値と純関数だけ= `invoke` / `listen` を
 * 呼ばない・import しない。Agents の窓と文書の窓の両方が import する)
 * ```ts
 * export const AGENTS_OPEN_ROW_EVENT = 'agents_open_row';   // Rust の AGENTS_OPEN_ROW_EVENT と同じ綴り。payload = { key }
 * export function rootRowHint(rootName: string, windowOpen: boolean): string;
 *   // windowOpen が真 → `Show <rootName>`・偽 → `Open <rootName> in Vellis`(名前は渡されたまま。切り詰めない・囲まない)
 * ```
 * command の名前(`agents_open_root`・`agents_root_windows`・`agent_root_pending`)は TS の定数にしない。ページが文字列で書き
 * (`invoke('agents_open_root', { key })`)、このテストが Rust の定数と 1 文字ずつ照らす(今ある command と同じ流儀。文字列で書いてあると
 * AC-94-2 の「Agents の窓が呼べる command」の走査にもそのまま掛かる)。
 *
 * ### 新しいファイル `src/lib/agents/agent-panel-open.ts`(文書の窓だけが使う。**Agents の窓の import の木に入れない**= `agent-panel.ts`・
 * `snapshot.ts`・`agent-root.ts`・`AgentsWindowView.svelte` から import しない。入れると AC-94-2 の走査が `agent_panel_open` を拒む)
 * ```ts
 * import { invoke } from '$lib/ipc';
 * export interface AgentRowOpenHandlers {
 *   onOpenTmux?: (session: string, detachOthers: boolean) => void;   // +page の openTmuxTab(要件95 契約6)
 *   onOpenAttach?: (sessionId: string, name: string) => void;        // +page の openClaudeAttachTab
 *   onNotice?: (text: string) => void;                               // 開けなかったときの 1 行
 * }
 * export async function openAgentRow(key: string, detachOthers: boolean, handlers: AgentRowOpenHandlers): Promise<void>;
 *   // 要件102 契約7 の「Rust が key で行を引き直し、何を開くかを答える」所。今 AgentSessionsPanel.svelte の open() にある中身をここへ移す:
 *   // invoke('agent_panel_open', { key }) を 1 回 → tmux: onOpenTmux(session, detachOthers)・attach: onOpenAttach(id, name)・
 *   // notice: onNotice(text)・shown / nothing / ほか: 何もしない。invoke が失敗したら onNotice(失敗の文言)(投げない)
 * ```
 * `'agent_panel_open'` の文字列は、src/ の(テストでない)コードでこのファイルの 1 か所だけにする(入口は 1 つ)。
 *
 * ### `src/components/AgentSessionsPanel.svelte`(要件102 のテストは書き換えない。振る舞いは変えない)
 * - `open(key, detachOthers)`: `menu = null` の後は `openAgentRow(key, detachOthers, { onOpenTmux, onOpenAttach, onNotice: showClickNotice })` に任せる
 *   (渡す 3 つは props の `onOpenTmux`・`onOpenAttach` と今の `showClickNotice` につながる関数。`invoke('agent_panel_open'` は自分で書かない)
 * - `export function showNotice(text: string): void`(`showClickNotice` と同じ 1 行= `agents-click-notice`・`AGENTS_PANEL_NOTICE_MS` で消える。
 *   一覧が届く前でも出る。Rust には何も送らない)
 *
 * ### `src/components/agents/AgentsWindowView.svelte`(props を 2 つ足す。どちらも任意= 渡さなくても今までどおり動く)
 * ```ts
 * onOpenRoot?: (key: string) => void;      // root のある外の行が押された: その root の Vellis の窓を開く(あれば前に出す)
 * openRootKeys?: readonly string[];         // 押すと既にある窓が前に出る行の key(`agents_root_windows` の答え)。既定 []
 * ```
 * - root のある外の行= `origin.place !== 'vellis'` で、入っているカードの root がある(`RootGroup.path !== null`)行。This Mac もリモートも、
 *   薄い行(`data-stale`)も同じ。押すと今の選ぶ動き(`selectedKey`・`onMarkRead(row.key)`・Copy が出る)の後に `onOpenRoot?.(row.key)` を 1 回
 *   (渡すのは key だけ)。行の中のボタン(キーボードの入口)を押しても 1 回。サブエージェントの行(`agent-children-list-<key>` の中)は親の行と同じ。
 *   `+N` と Copy は今までどおり行のクリックにしない
 *   → 要件122 で改めた(2026-12-21・仕様の変更に合わせる。根拠=要件122 契約5・8): `+N` は無くなった。サブエージェントの行は
 *   `agent-subagents-<key>` の中の `subagent-row-<id>` で、押すと親の行と同じ。行の頭の開閉の印(`agent-twisty-<key>`)は行のクリックにしない
 * - Vellis の組の行(`agent-open-<key>`)は今のまま `onFocusSession(session_id)`。root の無い行(Other のカード)は今のまま既読だけ
 * - 外の行に `data-testid="agent-open-<key>"` を付けない(要件94 の既存のテストが無いことを見ている)
 * - 説明: root のある外の行の**最初のボタン(今の `button.agent-main`)**の `title` に `rootRowHint(group.name, openRootKeys.includes(row.key))`。
 *   行の `<li>` 自身には `title` を付けない(Copy や `+N` に同じ説明が掛からないように)。Vellis の組の行と root の無い行には `title` を付けない
 *
 * ### `src/routes/agents/+page.svelte`(Agents の窓。呼べる command は AC-94-2 の集合だけ)
 * - 行を押した: `invoke('agents_open_root', { key })`(失敗は握る)。部品へ `onOpenRoot={…}` と `openRootKeys={…}`(か `{openRootKeys}`)を渡す
 * - `invoke<string[]>('agents_root_windows')`(引数なし・失敗は握る)の答えを部品の `openRootKeys` に渡す。聞く時= ① mount のとき
 *   ② 一覧がイベント(`agents_snapshot`)で来たとき ③ Agents の窓にフォーカスが戻ったとき ④ `agents_open_root` が答えた後
 * - `invoke(` の 1 つ目の引数は文字列で書く(定数や変数にしない)。パス・root・ホスト・`ssh://`・`file://` を作らない・渡さない
 * - 関数の名前に `fetch` で終わるものを使わない(要件94 の走査が `fetch(` の文字を禁じている)
 *
 * ### `src/routes/+page.svelte`(文書の窓)
 * ```ts
 * import { AGENTS_OPEN_ROW_EVENT } from '$lib/agents/agent-root';
 * import { openAgentRow } from '$lib/agents/agent-panel-open';
 *
 * function openRowFromAgentsWindow(key: string) {                      // Agents の窓で押された行を、この窓で出す(入口はここ 1 つ)
 *   if (rootPicker.open && rootPicker.returnable) closeDashboard();     // 1 つ目の文(周回2b の追補)。戻れる Dashboard(Go ▸ Dashboard)は閉じてから進む
 *   if (rootPicker.open || !windowState.root) return;                   // 2 つ目の文。root の無い窓・戻れない選択画面(履歴の選択画面)では何もしない
 *   void openAgentRow(key, false, { onOpenTmux: openTmuxTab, onOpenAttach: openClaudeAttachTab, onNotice: … });
 * }
 * async function openPendingAgentRow() { … }               // invoke<string | null>('agent_root_pending')(引数なし・失敗は握る)→ key があれば openRowFromAgentsWindow(key)
 * ```
 * - 周回2b の追補(2026-12-11・オーケストレーターの決定): Dashboard の扱いは要件94 契約7 の `agents_show_terminal` の受け手とそろえる。
 *   1 つ目の文は、その受け手にある文と同じ `if (rootPicker.open && rootPicker.returnable) closeDashboard();`。閉じるのは今ある `closeDashboard()` の 1 回だけ
 *   (本体で `rootPicker` に代入しない・`openDashboard`・`handleDashboardTrigger`・`applyRoot` を呼ばない)。戻れない選択画面は閉じない(2 つ目の文で何もせずに戻る)。
 *   Dashboard を閉じるのはこの関数の中だけ(`listen` の受け手と `openPendingAgentRow` は key を渡すだけ)
 * - `onNotice` の先(`openRowFromAgentsWindow` の本体の中に書くか、名前を付けた関数 1 つに出す。出すなら `function 名前(text: string)` の宣言で書く):
 *   `revealPanel('agents')` → `await tick()` → `agentsPanel?.showNotice(text)`。
 *   パネルを出すのはこの 1 行を見せるときだけ(tmux・Background のタブは、パネルを隠していても開く)
 * - `listen(AGENTS_OPEN_ROW_EVENT, (e) => openRowFromAgentsWindow(e.payload.key))` を 1 か所(`$lib/events` の listen= この窓宛てだけ受ける)
 * - 起動の `onMount` の中で、`startupSettled = true` の後に `openPendingAgentRow()` を 1 回(呼ぶのはここだけ)
 * - ここから `openAgentRow(` を呼ぶのは `openRowFromAgentsWindow` の 1 か所。tmux・claude-attach のタブを作る所は今の `openTmuxTab`・
 *   `openClaudeAttachTab` のまま増やさない
 * - 識別子に `Agents` と `Panel` を続けて書かない(要件94 AC-94-15 の走査が src/ の全部で禁じている)。コメントの外は英語(要件51)
 *
 * ## 判断の記録(test-writer 2026-12-11 周回2)
 * - 「同じ関数」は案 A にした(`openAgentRow` を `src/lib/agents/` に出し、パネルとページが呼ぶ)。要件102 のテストは `$lib/ipc` を mock して
 *   `agent_panel_open({ key })` を見ているので、書き換えずに通る。ページは 1 行を見せるときだけパネルを出す
 * - 説明の文言は行の最初のボタンの `title` に置いた(行の `<li>` に置くと Copy と `+N` にも同じ説明が出る)
 * - 説明の出し分けは行の key で決める(`openRootKeys` に入っているか)。部品は同じカードのほかの行に広げない(Rust が行ごとに答える)
 * - `agents_root_windows` を聞き直す時は上の ①〜④ に決めた(文書の窓の開け閉めでは一覧が流れないので、フォーカスと押した後で拾う)
 * - 起動のときの引き渡しは `startupSettled = true` の後(root が決まり、タブの集合の復元が済んだ後。開いたタブは控えにも残る)
 * - Web の側の AC-103-8 は新しく固定しない(要件59・要件102 のテストを書き換えずに緑のままにすることで見る。ハッシュでは固定しない=
 *   要件102 が試用で直されると、このテストの書き換えが要るようになるため)
 *
 * ## 判断の記録(test-writer 2026-12-11 周回2b の追補)
 * - 行き先の窓が戻れる Dashboard を出しているときは、閉じてからセッションを出す(オーケストレーターの決定。前の形= 最初の文が守りだけ= では、
 *   窓が前に出るだけでセッションが出なかった)。文の形は `agents_show_terminal` の受け手と同じ 1 文にし、走査で 2 つが同じであることも見る
 * - 閉じる所は `openRowFromAgentsWindow` の中の 1 か所にした(イベントで来た行も、起動のときの引き渡しも同じ関数を通るので、扱いが 1 つになる。
 *   新しい窓は Dashboard を出していないので、起動のときは 1 つ目の文が何もしないだけ)
 * - 文書の窓のページは JSDOM に載せていないので、ここは文字面の走査で見る(閉じた後にセッションが出ることは実機のゲートで辿る)
 *
 * ## 周回4 の約束(test-writer 2026-12-11。確かめ 2 回目の M-1 の直し= オーケストレーターの決定。implementer はこれに従う)
 * リポジトリのフォルダの外に作った git の worktree で動いている行は、Agents の窓ではもとのリポジトリのカードに並ぶ(要件94 契約16)が、
 * そのリポジトリの窓の `agent_panel_open(key)` は行を知らず `nothing` を返す(要件102 契約4= cwd が root かその下の行だけ)。
 * Agents の窓から渡された行を行き先の窓が出せなかったとき(答えが `nothing`)は、その窓の Agents のパネルに 1 行を出す
 * (契約1 の 2 の 2: root のある This Mac の行には「タブ」か「1 行」のどちらかが出る)。
 * - `src/lib/agents/agent-root.ts` に公開の定数を 1 つ足す:
 *   ```ts
 *   export const NOT_UNDER_THIS_FOLDER_NOTICE = "Not running under this folder — it can't be shown here.";
 *   ```
 *   `—` は U+2014(前後に半角の空白 1 つずつ)・`'` は U+0027。要件102 の `Running in <場所> — it can't be shown here.` と同じ終わり方。
 *   文言を書くのはこの 1 か所だけ(src/ のテストでないコードのほかの所に書かない。Rust にも足さない)
 *   **要件106 の R4(2026-12-11 由谷承認)で文言を改めた**: 定数の値は `This session can't be shown here.`(ASCII だけ。em dash は無い。
 *   定数の名前・置き場・使う所は変えない)。上の 3 行は周回4 のときの約束の記録で、文言の確かめ(下の describe の先頭の 3 本)は新しい文言を見る
 * - `src/lib/agents/agent-panel-open.ts`: `AgentRowOpenHandlers` に `onNothing?: () => void;` を足し、答えが `nothing` のときだけ
 *   `handlers.onNothing?.()`(値のテスト= ./agent-panel-open.req103.acceptance.test.ts)。このファイルは文言も定数も知らない
 * - `src/routes/+page.svelte`(足すのは import の名前 1 つと、handlers の 1 行):
 *   ```ts
 *   import { AGENTS_OPEN_ROW_EVENT, NOT_UNDER_THIS_FOLDER_NOTICE, type AgentsOpenRow } from '$lib/agents/agent-root';
 *   function openRowFromAgentsWindow(key: string) {
 *     if (rootPicker.open && rootPicker.returnable) closeDashboard();   // 変えない(1 つ目の文)
 *     if (rootPicker.open || !windowState.root) return;                  // 変えない(2 つ目の文)
 *     void openAgentRow(key, false, {
 *       onOpenTmux: openTmuxTab,
 *       onOpenAttach: openClaudeAttachTab,
 *       onNotice: (text) => void showAgentsNotice(text),
 *       onNothing: () => void showAgentsNotice(NOT_UNDER_THIS_FOLDER_NOTICE)
 *     });
 *   }
 *   ```
 *   - `onNothing` は引数なしの矢印関数で書き(`onNothing: () => …`)、中で今ある `showAgentsNotice(…)` を定数で 1 回呼ぶ
 *     (文字列をここに書かない・key を渡さない・タブを開く関数や `invoke` を呼ばない)
 *   - `showAgentsNotice` は今のまま(`function showAgentsNotice(text: string)` の宣言。`revealPanel('agents')` → `await tick()` →
 *     `agentsPanel?.showNotice(text)`)。使うのは `openRowFromAgentsWindow` の `onNotice` と `onNothing` の 2 か所だけ
 *     (隠したパネルを出すのは、1 行を見せるこの 2 つの答えのときだけ。tmux・Background・shown では出さない)
 *   - 定数の名前がページに出るのは import とこの 1 か所の 2 回。`onNothing` がページに出るのは 1 回
 *   - イベントで来た行も、新しい窓の起動のときの引き渡し(`openPendingAgentRow`)も `openRowFromAgentsWindow` を通るので、どちらの道でも同じ 1 行になる
 * - `src/components/AgentSessionsPanel.svelte`: 変えない。`open()` が渡すのは今の 3 つ(`onOpenTmux`・`onOpenAttach`・`onNotice`)で、
 *   `onNothing` を渡さない(パネルで押した行が一覧から消えていたときは今までどおり何も出さない= 要件102)。このファイルに `onNothing` も定数も書かない
 * - Agents の窓(`routes/agents/+page.svelte`・`AgentsWindowView.svelte`)は定数も `onNothing` も使わない
 * - 変えないもの: Rust(`agent_panel_open`・`agents_open_root`・`plan_for_row`。`session_key` は今までどおり渡す)・command とイベントの名前と
 *   答えの形・`'agent_panel_open'` を書く 1 か所・要件102 のテスト
 *
 * ## 判断の記録(test-writer 2026-12-11 周回4)
 * - 口の名前は `onNothing` にした(答えの `nothing` と同じ語で、ほかの 3 つの `on…` と並ぶ)。引数は渡さない(key も答えも要らない。
 *   文言は口を渡した側が決める= `openAgentRow` は 1 行の中身を知らないまま)
 * - 定数の名前は `NOT_UNDER_THIS_FOLDER_NOTICE` にした(文言の語のまま。`…_NOTICE` は Agents のパネルの 1 行= `showNotice` と同じ語)
 * - 1 行を出す先は今ある `showAgentsNotice` に固定した(周回2 は名前を約束にしなかったが、`notice` と同じ関数を通ることを走査で見るため。
 *   関数は HEAD に既にあるので、実装が合わせる所は無い)
 * - 綴りの違う答え(`Nothing`・`none` など)は「知らない答え」として何もしない側に入れた(Rust の答えは `nothing` の 1 つ)
 * - 行が一覧から消えた直後に窓が聞いたとき(Rust が `nothing` を返すもう 1 つの元)も同じ 1 行になる。分ける材料は Web の側に無い(Rust は変えない)
 * - 文書の窓のページは JSDOM に載せていないので、配線は文字面の走査で見る。1 行が本当に出ることは実機のゲート G16 が辿る
 *
 * ## 赤の源
 * (周回2)`./agent-root` が無いので import で赤(ファイルごと)。実装の後も、ページと部品の配線が無い間は走査が赤。
 * (周回4)`NOT_UNDER_THIS_FOLDER_NOTICE` が無い(import した値が undefined)ので定数の値と置き場の 3 本が赤・ページの handlers に `onNothing` が
 * 無いので配線の走査(改めた 1 本= 'the page: openRowFromAgentsWindow leaves a Dashboard…' と、足した 3 本)が赤。
 * 'showAgentsNotice is the one way to the line' は今も緑(変えない動きの守り)。足した describe の最後の 1 本のうちパネルと Agents の窓の側の
 * 確かめは今も通るが、同じ `it` の「`onNothing` を書くのは opener とページだけ」が赤になる。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { AGENTS_OPEN_ROW_EVENT, NOT_UNDER_THIS_FOLDER_NOTICE, rootRowHint } from './agent-root';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const SRC = resolve(__dirname, '../..');
const REPO = resolve(SRC, '..');

const AGENTS_PAGE = 'routes/agents/+page.svelte';
const DOCUMENT_PAGE = 'routes/+page.svelte';
const VIEW = 'components/agents/AgentsWindowView.svelte';
// 要件111 で改めた(B): Agents のパネルは Sessions のパネル(SessionsPanel.svelte)に替わった(契約1)。前= components/AgentSessionsPanel.svelte。
const PANEL = 'components/SessionsPanel.svelte';
const ROOT_MODULE = 'lib/agents/agent-root.ts';
const OPENER = 'lib/agents/agent-panel-open.ts';

const readSrc = (rel: string) => (existsSync(resolve(SRC, rel)) ? readFileSync(resolve(SRC, rel), 'utf8') : '');

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** The file's code without comments ('' when the file is not there). */
const code = (rel: string) => withoutComments(readSrc(rel));

function balanced(src: string, from: number, open = '(', close = ')'): string {
	const at = src.indexOf(open, from);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === open) depth++;
		else if (c === close) {
			depth--;
			if (depth === 0) return src.slice(at, i + 1);
		}
	}
	throw new Error(`unbalanced ${open} at ${from}`);
}

function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
}

/**
 * 本体の文字面と、その中に名前の出てくる関数(`function 名前(` で宣言されたもの・1 段)の本体。
 * 呼び出し(`名前(…)`)でも、値として渡した形(`onNotice: 名前`)でも拾う。`skip` の名前は辿らない。
 */
function withNamedFunctions(src: string, body: string, skip: string[]): string {
	let text = body;
	const seen = new Set(skip);
	for (const m of body.matchAll(/\b([a-zA-Z_]\w*)\b/g)) {
		const name = m[1]!;
		if (seen.has(name)) continue;
		seen.add(name);
		const fn = functionBody(src, name);
		if (fn) text += `\n${fn}`;
	}
	return text;
}

/**
 * `{ …, <name>: <値>, … }` と書かれた口の値の文字面(同じ深さの次の `,` か、囲みの閉じる所まで)。`<name>:` が無ければ null
 * (`{ onNothing }` のような省いた書き方は拾わない= 約束は `onNothing: () => …` の形)。
 */
function handlerValue(args: string, name: string): string | null {
	const m = new RegExp(`\\b${name}\\s*:`).exec(args);
	if (!m) return null;
	const from = m.index + m[0].length;
	let depth = 0;
	for (let i = from; i < args.length; i++) {
		const c = args[i]!;
		if (c === '(' || c === '{' || c === '[') depth++;
		else if (c === ')' || c === '}' || c === ']') {
			if (depth === 0) return args.slice(from, i).trim();
			depth--;
		} else if (c === ',' && depth === 0) return args.slice(from, i).trim();
	}
	return args.slice(from).trim();
}

function listenArgs(src: string, event: string): string {
	const at = src.search(new RegExp(`listen(?:<[^(]*>)?\\(\\s*${event}\\s*,`));
	expect(at, `must listen(${event}, …)`).toBeGreaterThanOrEqual(0);
	return balanced(src, at);
}

const count = (src: string, re: RegExp) => (src.match(re) ?? []).length;

/** `invoke('<cmd>'` (型の引数つきでも)に続く文字面。 */
const invokeOf = (cmd: string, tail: string) => new RegExp(`invoke(?:<[^(]*>)?\\(\\s*'${cmd}'${tail}`);

/** src/ の下の .ts / .svelte(テスト・フィクスチャ・型の宣言を除く)。コメントは剥がす。[src からの相対パス, 中身]。 */
function frontEndSources(): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	const walk = (abs: string, rel: string) => {
		for (const name of readdirSync(abs).sort()) {
			if (name === '__fixtures__' || name === 'node_modules') continue;
			const next = join(abs, name);
			const nextRel = rel === '' ? name : `${rel}/${name}`;
			if (statSync(next).isDirectory()) walk(next, nextRel);
			else if (/\.(ts|svelte)$/.test(name) && !/\.(test|spec)\.ts$/.test(name) && !name.endsWith('.d.ts')) {
				out.push([nextRel, withoutComments(readFileSync(next, 'utf8'))]);
			}
		}
	};
	walk(SRC, '');
	return out;
}

/** `entries` から(推移的に)import される src/ の下の .svelte / .ts(src からの相対パス)。AC-94-2 の走査と同じ辿り方。 */
function importTree(entries: string[]): string[] {
	const seen = new Set<string>();
	const queue: string[] = [];
	const enqueue = (rel: string) => {
		if (seen.has(rel) || !existsSync(resolve(SRC, rel))) return;
		seen.add(rel);
		queue.push(rel);
	};
	for (const entry of entries) enqueue(entry);
	while (queue.length > 0) {
		const rel = queue.shift()!;
		for (const m of code(rel).matchAll(/(?:from\s*|import\s*\(\s*|import\s+)'([^']+)'/g)) {
			const spec = m[1]!;
			let target: string | null = null;
			if (spec.startsWith('$lib/')) target = `lib/${spec.slice('$lib/'.length)}`;
			else if (spec.startsWith('.')) target = posix.normalize(posix.join(posix.dirname(rel), spec));
			if (target === null) continue;
			if (/\.(svelte|ts)$/.test(target)) enqueue(target);
			else {
				enqueue(`${target}.ts`);
				enqueue(`${target}.svelte.ts`);
				enqueue(`${target}/index.ts`);
			}
		}
	}
	return [...seen].sort();
}

/** 文書の窓の受け手の 1 つ目の文: 戻れる Dashboard は閉じる(要件94 契約7 の `agents_show_terminal` の受け手にある文と同じ)。 */
const LEAVE_DASHBOARD = String.raw`if\s*\(\s*rootPicker\.open\s*&&\s*rootPicker\.returnable\s*\)\s*closeDashboard\(\s*\)\s*;`;
/** 2 つ目の文: root の無い窓・戻れない選択画面では何もしない。 */
const WINDOW_GUARD = String.raw`if\s*\(\s*rootPicker\.open\s*\|\|\s*!\s*windowState\.root\s*\)\s*return\s*;`;

/** 周回4 の 1 行(要件106 契約5 の 2・R4 で改めた文言。ASCII だけ= em dash は無い)。 */
const NOT_UNDER_THIS_FOLDER = "This session can't be shown here.";
/** 文言の始まり(ほかの所に書かれていないことを見る目印)。 */
const NOT_UNDER_WORDS = "This session can't be shown";

const rustAgentRoot = () => readFileSync(resolve(REPO, 'src-tauri/src/agent_root.rs'), 'utf8');

/** `pub const <NAME>: &str = "…";` の値(Rust の正本)。 */
function rustConst(name: string): string {
	const m = rustAgentRoot().match(new RegExp(`pub const ${name}: &str = "([^"]+)";`));
	expect(m, `src-tauri/src/agent_root.rs defines ${name}`).not.toBeNull();
	return m![1]!;
}

// ---------------------------------------------------------------------------
// 名前(Rust と同じ綴り)
// ---------------------------------------------------------------------------

describe('AC-103-4 / AC-103-6: the names match the Rust side letter for letter', () => {
	it('the event that hands a row to a document window, and its payload { key }', () => {
		expect(AGENTS_OPEN_ROW_EVENT).toBe('agents_open_row');
		expect(rustConst('AGENTS_OPEN_ROW_EVENT')).toBe(AGENTS_OPEN_ROW_EVENT);
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h): Agents の窓の右クリックの Open and Detach Others): 運ぶのは key と、
		// Open and Detach Others のときだけの detach(`detach_others`。false のときの JSON は key だけ= acceptance_req110b.rs)。ほかは運ばない。
		const body = /pub struct AgentsOpenRow\s*\{([^}]*)\}/.exec(rustAgentRoot().replace(/\/\/[^\n]*/g, ''))?.[1] ?? '';
		const fields = [...body.matchAll(/pub\s+(\w+)\s*:/g)].map((m) => m[1]);
		expect(fields, 'the payload carries the key (and the detach of Open and Detach Others) and nothing else').toEqual(['key', 'detach_others']);
	});

	it('the three commands: the literals the pages invoke are the Rust constants', () => {
		const openRoot = rustConst('AGENTS_OPEN_ROOT_COMMAND');
		const rootWindows = rustConst('AGENTS_ROOT_WINDOWS_COMMAND');
		const pending = rustConst('AGENT_ROOT_PENDING_COMMAND');
		expect([openRoot, rootWindows, pending]).toEqual(['agents_open_root', 'agents_root_windows', 'agent_root_pending']);

		const agentsPage = code(AGENTS_PAGE);
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h): Agents の窓の右クリックの Open and Detach Others): 引数の形は下の 'agents_open_root takes { key } only…' で見る({ key } か、Open and Detach Others の { key, detachOthers: true })。
		expect(agentsPage, `the Agents window invokes '${openRoot}' with its arguments`).toMatch(invokeOf(openRoot, '\\s*,'));
		expect(agentsPage, `the Agents window invokes '${rootWindows}' without arguments`).toMatch(invokeOf(rootWindows, '\\s*\\)'));
		const documentPage = code(DOCUMENT_PAGE);
		expect(documentPage, `a document window invokes '${pending}' without arguments`).toMatch(invokeOf(pending, '\\s*\\)'));
	});

	it('each command is written in its own window only (Rust refuses the other callers)', () => {
		const holders = (literal: string) =>
			frontEndSources()
				.filter(([, src]) => src.includes(literal))
				.map(([rel]) => rel);
		expect(holders("'agents_open_root'")).toEqual([AGENTS_PAGE]);
		expect(holders("'agents_root_windows'")).toEqual([AGENTS_PAGE]);
		expect(holders("'agent_root_pending'")).toEqual([DOCUMENT_PAGE]);
	});

	it('agent-root.ts holds values and pure functions only (no IPC, no listener)', () => {
		const src = code(ROOT_MODULE);
		expect(src, `src/${ROOT_MODULE} exists`).not.toBe('');
		expect(src).toMatch(/export\s+const\s+AGENTS_OPEN_ROW_EVENT\s*=\s*'agents_open_row'/);
		expect(src).toMatch(/export\s+function\s+rootRowHint\s*\(/);
		for (const needle of ['invoke', 'listen(', '$lib/ipc', '$lib/events', '@tauri-apps', 'ssh://', 'file://']) {
			expect(src, `${ROOT_MODULE} must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-103-7 — 説明の文言
// ---------------------------------------------------------------------------

describe('AC-103-7: the words a row shows on hover', () => {
	it('Open <root name> in Vellis when a press opens a new window; Show <root name> when a window is already open', () => {
		expect(rootRowHint('product-vellis', false)).toBe('Open product-vellis in Vellis');
		expect(rootRowHint('product-vellis', true)).toBe('Show product-vellis');
		expect(rootRowHint('render-farm', false)).toBe('Open render-farm in Vellis');
		expect(rootRowHint('render-farm', true)).toBe('Show render-farm');
	});

	it('the name is used as it is given (spaces, other scripts, the root folder, markup characters)', () => {
		expect(rootRowHint('my notes', false)).toBe('Open my notes in Vellis');
		expect(rootRowHint('設計メモ', true)).toBe('Show 設計メモ');
		expect(rootRowHint('/', false)).toBe('Open / in Vellis');
		expect(rootRowHint('<b>x</b>', true)).toBe('Show <b>x</b>');
		const long = 'a'.repeat(200);
		expect(rootRowHint(long, false)).toBe(`Open ${long} in Vellis`);
	});

	it('the words around the name are English', () => {
		for (const open of [true, false]) expect(rootRowHint('x', open)).toMatch(/^[\x20-\x7e]+$/);
	});
});

// ---------------------------------------------------------------------------
// AC-103-6 / AC-103-5 — Agents の窓が渡すのは key だけ
// ---------------------------------------------------------------------------

describe('AC-103-6 / AC-103-5: the Agents window hands Rust the row key and nothing else', () => {
	it('every invoke of the page names its command with a string literal (so the allowed-set scan of AC-94-2 sees each one)', () => {
		const page = code(AGENTS_PAGE);
		const firstArgs = [...page.matchAll(/\binvoke(?:<[^(]*>)?\(\s*([^\s,)]+)/g)].map((m) => m[1]!);
		// 6 before 要件103 (snapshot, always on top, focus session, mark read, ssh hosts, remote hosts) + the two of 要件103.
		expect(firstArgs.length, `invoke calls found: ${firstArgs.join(', ')}`).toBeGreaterThanOrEqual(8);
		for (const first of firstArgs) {
			expect(first, `invoke(${first}, …): the command is a string literal, not a name`).toMatch(/^'[a-z_]+'$/);
		}
	});

	it('agents_open_root takes { key } only; agents_root_windows takes nothing', () => {
		const page = code(AGENTS_PAGE);
		const argsOf = (cmd: string) =>
			[...page.matchAll(new RegExp(`invoke(?:<[^(]*>)?\\(\\s*'${cmd}'\\s*([^)]*)\\)`, 'g'))].map((m) => m[1]!.replace(/\s+/g, ''));
		const opens = argsOf('agents_open_root');
		expect(opens.length, 'the page invokes agents_open_root').toBeGreaterThanOrEqual(1);
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h): Agents の窓の右クリックの Open and Detach Others): { key } のほかに、Open and Detach Others のときだけ
		// detachOthers: true を足してよい(パス・root・ホストは今までどおり渡さない)。
		for (const args of opens) {
			expect(args, 'the key (and detachOthers: true for Open and Detach Others) and nothing else (no path, root or host)').toMatch(
				/^,(?:\{key\}|\{key,detachOthers:true\}|detachOthers\?\{key,detachOthers:true\}:\{key\})$/
			);
		}
		const asks = argsOf('agents_root_windows');
		expect(asks.length, 'the page invokes agents_root_windows').toBeGreaterThanOrEqual(1);
		for (const args of asks) expect(args, 'no argument').toBe('');
	});

	it('the page gives the view onOpenRoot and openRootKeys', () => {
		const tag = code(AGENTS_PAGE).match(/<AgentsWindowView\b[\s\S]*?\/>/)?.[0] ?? '';
		expect(tag, 'the page renders AgentsWindowView').not.toBe('');
		expect(tag, 'the page passes onOpenRoot').toMatch(/\bonOpenRoot=\{[^}]+\}|\{onOpenRoot\}/);
		expect(tag, 'the page passes openRootKeys').toMatch(/\bopenRootKeys=\{[^}]+\}|\{openRootKeys\}/);
		expect(tag).not.toMatch(/\bonOpenRoot=\{\s*(?:null|undefined)\s*\}/);
	});

	it('the view: the two props are optional and the press hands over the key only', () => {
		const view = code(VIEW);
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h): Agents の窓の右クリックの Open and Detach Others): 省略できる 2 つめの引数 detachOthers を足す。
		expect(view, 'onOpenRoot?: (key: string, detachOthers?: boolean) => void').toMatch(
			/onOpenRoot\?\s*:\s*\(\s*key\s*:\s*string\s*,\s*detachOthers\?\s*:\s*boolean\s*\)\s*=>\s*void/
		);
		expect(view, 'openRootKeys is optional').toMatch(/openRootKeys\?\s*:/);
		const calls = [...view.matchAll(/\bonOpenRoot\s*(?:\?\.)?\(\s*([^)]*)\)/g)].map((m) => m[1]!.trim());
		expect(calls.length, 'the view calls onOpenRoot').toBeGreaterThanOrEqual(1);
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h): Agents の窓の右クリックの Open and Detach Others): 押下と Open は key 1 つ、Open and Detach Others だけ (key, true)。
		for (const arg of calls) expect(arg, 'the row key (and the detach of Open and Detach Others)').toMatch(/^(?:\w+\.)?key(?:\s*,\s*(?:true|detachOthers))?$/);
		expect(calls.some((arg) => /,\s*(?:true|detachOthers)$/.test(arg)), 'Open and Detach Others hands over (key, true)').toBe(true);
		expect(view, 'the hover words come from the one function').toMatch(/import\s*\{[^}]*\brootRowHint\b[^}]*\}\s*from\s*'\$lib\/agents\/agent-root'/);
		expect(view).toContain('rootRowHint(');
	});

	it('nothing of the Agents window builds a root, a path or a host, or reaches for a document window command', () => {
		for (const rel of [AGENTS_PAGE, VIEW]) {
			const src = code(rel);
			expect(src, `src/${rel} exists`).not.toBe('');
			for (const needle of [
				'ssh://',
				'file://',
				'set_root',
				'agent_panel_open',
				'agent_root_pending',
				'AGENTS_OPEN_ROW_EVENT',
				'openAgentRow',
				'agent-panel-open',
				'tmux_open',
				'tmux_reveal',
				'claude_attach_open',
			]) {
				expect(src, `${rel} must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
			}
			// 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1・AC-125-3): Agents の窓の New Window が呼ぶ
			// `agents_new_window` が入ったので、文書の窓の command `new_window` の禁止を部分文字列から「語の前が英数字・_ でない new_window」に改めた
			// (前= 'new_window' を含まない → 後= 前に英数字・_ の無い new_window を含まない。文書の窓の new_window を禁じる意図は同じ)。
			expect(src, `${rel} must not reach for the document windows' new_window`).not.toMatch(/(?<![A-Za-z0-9_])new_window/);
		}
	});

	it('the opener of the document windows (agent-panel-open.ts) is not in the import tree of the Agents window', () => {
		const tree = importTree([AGENTS_PAGE]);
		expect(tree, 'the page renders the view').toContain(VIEW);
		expect(tree, 'the view takes the hover words from agent-root.ts').toContain(ROOT_MODULE);
		expect(existsSync(resolve(SRC, OPENER)), `src/${OPENER} exists`).toBe(true);
		expect(tree, 'agent_panel_open is a command of the document windows (AC-94-2)').not.toContain(OPENER);
	});
});

// ---------------------------------------------------------------------------
// AC-103-4 — 文書の窓: パネルの行を押したときと同じ関数
// ---------------------------------------------------------------------------

describe('AC-103-4: the document window shows the row through the one function of the Agents panel', () => {
	it("one door: 'agent_panel_open' is written once in the front-end code, in agent-panel-open.ts", () => {
		const holders = frontEndSources()
			.filter(([, src]) => src.includes('agent_panel_open'))
			.map(([rel]) => rel);
		expect(holders).toEqual([OPENER]);
		const opener = code(OPENER);
		expect(count(opener, /agent_panel_open/g)).toBe(1);
		expect(opener).toMatch(invokeOf('agent_panel_open', '\\s*,\\s*\\{\\s*key\\s*\\}\\s*\\)'));
		expect(opener).toMatch(/export\s+(?:async\s+)?function\s+openAgentRow\s*\(\s*key\s*:\s*string\s*,\s*detachOthers\s*:\s*boolean\s*,/);
		for (const needle of ['workspace', 'tmux_open', 'tmux_reveal', 'claude_attach_open', 'terminal_spawn', 'new_window']) {
			expect(opener, `${OPENER} opens nothing itself (${needle})`).not.toContain(needle);
		}
	});

	it('openAgentRow is called from two places only: the panel (a press) and the page (a row handed over by the Agents window)', () => {
		const callers = frontEndSources()
			.filter(([rel, src]) => rel !== OPENER && /\bopenAgentRow\s*\(/.test(src))
			.map(([rel]) => rel)
			.sort();
		expect(callers).toEqual([PANEL, DOCUMENT_PAGE].sort());
		expect(count(code(PANEL), /\bopenAgentRow\s*\(/g), 'the panel calls it from one place').toBe(1);
		expect(count(code(DOCUMENT_PAGE), /\bopenAgentRow\s*\(/g), 'the page calls it from one place').toBe(1);
	});

	it('the panel: a press goes through openAgentRow, and the panel offers showNotice for the one line', () => {
		const panel = code(PANEL);
		expect(panel).toMatch(/import\s*\{[^}]*\bopenAgentRow\b[^}]*\}\s*from\s*'\$lib\/agents\/agent-panel-open'/);
		const body = functionBody(panel, 'open');
		expect(body, 'the panel keeps function open(key, detachOthers)').not.toBeNull();
		expect(body!).toMatch(/openAgentRow\(\s*key\s*,\s*detachOthers\s*,/);
		expect(body!, 'the menu still closes on a press').toMatch(/menu\s*=\s*null/);
		expect(panel).toMatch(/export\s+function\s+showNotice\s*\(\s*text\s*:\s*string\s*\)/);
		// 要件111 で改めた(根拠= req-111.md 契約7): 入口は File ▸ New Session…(同じ openLaunchMenu で 3 種類のメニューを開く)。
		expect(panel, 'File ▸ New Session… keeps its door').toMatch(/export\s+function\s+openLaunchMenu\s*\(/);
	});

	it("the page: openRowFromAgentsWindow leaves a Dashboard it can return from, guards the window, then calls openAgentRow with the page's own openers", () => {
		const page = code(DOCUMENT_PAGE);
		expect(page).toMatch(/import\s*\{[^}]*\bopenAgentRow\b[^}]*\}\s*from\s*'\$lib\/agents\/agent-panel-open'/);
		const body = functionBody(page, 'openRowFromAgentsWindow');
		expect(body, '+page.svelte must define function openRowFromAgentsWindow(key)').not.toBeNull();
		expect(body!, 'the first statement: a Dashboard that can be left (Go ▸ Dashboard) is closed, as agents_show_terminal does').toMatch(
			new RegExp(`^\\{\\s*${LEAVE_DASHBOARD}`)
		);
		expect(body!, 'the second statement: nothing in a window without a root or while a root is being chosen (the history picker)').toMatch(
			new RegExp(`^\\{\\s*${LEAVE_DASHBOARD}\\s*${WINDOW_GUARD}`)
		);
		const at = body!.indexOf('openAgentRow(');
		expect(at, 'openRowFromAgentsWindow calls openAgentRow').toBeGreaterThan(-1);
		const args = balanced(body!, at);
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)): Agents の窓の右クリックの Open and Detach Others が
		// detach を行き先の窓まで運ぶので、2 つめの引数は渡ってきた detachOthers(押下・Open では false のまま)。
		expect(args, 'the key and the detach as they came (a press and Open detach nobody; Open and Detach Others does)').toMatch(/^\(\s*key\s*,\s*detachOthers\s*,/);
		// 周回4: 「何も無かった」の口 onNothing も渡す(前は 3 つ。中身は下の describe で見る)。
		for (const name of ['onOpenTmux', 'onOpenAttach', 'onNotice', 'onNothing']) expect(args, `the handlers carry ${name}`).toMatch(new RegExp(`\\b${name}\\s*:`));
		expect(args, 'a tmux row opens the way of the panel (openTmuxTab)').toMatch(/\bopenTmuxTab\b/);
		expect(args, 'a background row opens the way of the panel (openClaudeAttachTab)').toMatch(/\bopenClaudeAttachTab\b/);
		// No way of its own to a tab or to Rust: everything goes through openAgentRow and the two openers.
		for (const needle of ['invoke(', 'invoke<', 'workspace.newTmuxTab(', 'workspace.newClaudeAttachTab(', 'workspace.newTerminalTab(', 'workspace.activate(', 'tmux_reveal', 'claude_attach_open']) {
			expect(body!, `openRowFromAgentsWindow must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
	});

	it('a Dashboard that can be left is closed the way agents_show_terminal closes it; a history picker is left alone', () => {
		const page = code(DOCUMENT_PAGE);
		const body = functionBody(page, 'openRowFromAgentsWindow');
		expect(body, '+page.svelte must define function openRowFromAgentsWindow(key)').not.toBeNull();
		// 閉じるのは 1 か所・今ある closeDashboard()(右クリックのメニューも閉じる・root も文書も読み直さない)。条件は「戻れる Dashboard」だけ。
		expect(count(body!, /\bcloseDashboard\s*\(/g), 'the Dashboard is closed in one place').toBe(1);
		expect(count(body!, /\brootPicker\.returnable\b/g), 'only a Dashboard that can be left is closed (one condition)').toBe(1);
		expect(body!, 'rootPicker is not written here: closeDashboard() does it').not.toMatch(/\brootPicker(?:\.\w+)?\s*=(?!=)/);
		for (const needle of ['openDashboard(', 'handleDashboardTrigger(', 'toggleDashboard(', 'applyRoot(', 'set_root', 'selectFolderFromPicker(']) {
			expect(body!, `openRowFromAgentsWindow must not contain ${JSON.stringify(needle)} (a history picker stays up; no root is chosen for the user)`).not.toContain(needle);
		}
		// 順: 閉じる → 守り → openAgentRow。閉じた後は守りを通る(戻れる Dashboard は root のある窓だけが出す)。
		const close = body!.indexOf('closeDashboard(');
		const guard = body!.search(new RegExp(WINDOW_GUARD));
		const open = body!.indexOf('openAgentRow(');
		expect(close, 'closeDashboard() is called').toBeGreaterThan(-1);
		expect(guard, 'the guard follows the close').toBeGreaterThan(close);
		expect(open, 'openAgentRow follows the guard').toBeGreaterThan(guard);
		expect(body!.slice(0, guard), 'nothing stops the row before the guard: the Dashboard that can be left is closed, not a reason to give up').not.toMatch(/\breturn\b/);
		// 要件94 契約7 の受け手(agents_show_terminal)と同じ文にそろえる。
		expect(listenArgs(page, 'AGENTS_SHOW_TERMINAL_EVENT'), 'the receiver of agents_show_terminal leaves the Dashboard with the same statement').toMatch(
			new RegExp(LEAVE_DASHBOARD)
		);
		expect(functionBody(page, 'closeDashboard'), 'closeDashboard() is the page\'s own function').not.toBeNull();
	});

	// 周回4: 題だけ改めた(前は「— and only for a notice」)。1 行を出す答えが notice と nothing の 2 つになったため。中の確かめは 1 つも変えていない
	// (「2 つの答えのときだけ」は下の describe の 'the line is told from the two doors only' が数で見る)。
	it('a line to tell: the Agents panel is revealed, drawn, then told the one line — and not before openAgentRow has answered', () => {
		const page = code(DOCUMENT_PAGE);
		const body = functionBody(page, 'openRowFromAgentsWindow');
		expect(body).not.toBeNull();
		// 1 行を出す所は、本体の中に書いても、名前を付けた関数(`function` の宣言)に出してもよい。タブを開く 2 つの関数と revealPanel 自身は辿らない。
		const text = withNamedFunctions(page, body!, ['openRowFromAgentsWindow', 'openTmuxTab', 'openClaudeAttachTab', 'revealPanel', 'openAgentRow']);
		// 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約1): 1 行を出すパネルは Sessions のパネル。前= revealPanel('agents')・agentsPanel?.showNotice・後= revealPanel('sessions')・sessionsPanel?.showNotice。
		const reveal = text.search(/revealPanel\(\s*'sessions'\s*\)/);
		expect(reveal, "the notice reveals the panel: revealPanel('sessions')").toBeGreaterThan(-1);
		const rest = text.slice(reveal);
		const show = rest.search(/sessionsPanel\s*\??\.\s*showNotice\(/);
		expect(show, 'then the panel shows the line: sessionsPanel?.showNotice(…)').toBeGreaterThan(-1);
		expect(rest.slice(0, show), 'the panel is drawn in between (await tick())').toMatch(/\btick\(\s*\)/);
		// 利用者が隠したパネルは、1 行を見せる必要が無いのに出さない: openAgentRow を呼ぶ前にパネルに触れない。
		const before = body!.slice(0, body!.indexOf('openAgentRow('));
		expect(before).not.toContain('revealPanel(');
		expect(before).not.toContain('showNotice(');
		expect(body!, 'the line belongs to the Agents panel, not the tmux panel').not.toMatch(/revealPanel\(\s*'tmux'\s*\)/);
	});

	it('agents_open_row: one window-scoped listener hands the payload key to that function', () => {
		const page = code(DOCUMENT_PAGE);
		expect(page).toMatch(/import\s*\{[^}]*\bAGENTS_OPEN_ROW_EVENT\b[^}]*\}\s*from\s*'\$lib\/agents\/agent-root'/);
		// `$lib/events` の listen はこの窓宛てのイベントだけを受ける(@tauri-apps/api/event の listen は全部の窓が受けてしまう=要件33)。
		expect(page).toMatch(/import\s*\{[^}]*\blisten\b[^}]*\}\s*from\s*'\$lib\/events'/);
		expect(page).not.toMatch(/import\s*\{[^}]*\blisten\b[^}]*\}\s*from\s*'@tauri-apps\/api\/event'/);
		expect(count(page, /listen(?:<[^(]*>)?\(\s*AGENTS_OPEN_ROW_EVENT\b/g), 'one listener').toBe(1);
		const args = listenArgs(page, 'AGENTS_OPEN_ROW_EVENT');
		expect(args).toMatch(/openRowFromAgentsWindow\(/);
		expect(args).toContain('payload');
		expect(args).toMatch(/\bkey\b/);
		for (const needle of ['openAgentRow(', 'invoke(', 'invoke<', 'revealPanel(', 'openTmuxTab(', 'openClaudeAttachTab(', 'workspace.', 'closeDashboard(', 'rootPicker']) {
			expect(args, `the listener only hands the key over (${needle})`).not.toContain(needle);
		}
	});

	it('a new window: at startup, once, after the root and the tabs are settled, the key Rust kept goes to the same function', () => {
		const page = code(DOCUMENT_PAGE);
		expect(count(page, /'agent_root_pending'/g), 'asked from one place').toBe(1);
		const body = functionBody(page, 'openPendingAgentRow');
		expect(body, '+page.svelte must define function openPendingAgentRow()').not.toBeNull();
		expect(body!).toMatch(invokeOf('agent_root_pending', '\\s*\\)'));
		expect(body!).toMatch(/openRowFromAgentsWindow\(/);
		expect(body!, 'a failure is swallowed (the window still starts)').toMatch(/\.catch\(|\bcatch\b/);
		for (const needle of ['openAgentRow(', 'revealPanel(', 'openTmuxTab(', 'openClaudeAttachTab(', 'workspace.', 'closeDashboard(', 'rootPicker']) {
			expect(body!, `openPendingAgentRow only hands the key over (${needle})`).not.toContain(needle);
		}

		const uses = [...page.matchAll(/\bopenPendingAgentRow\s*\(/g)].map((m) => m.index ?? -1);
		const isDefinition = (at: number) => /function\s+$/.test(page.slice(Math.max(0, at - 16), at));
		const definitions = uses.filter(isDefinition);
		const calls = uses.filter((at) => !isDefinition(at));
		expect(definitions, 'defined once').toHaveLength(1);
		expect(calls, 'called from one place').toHaveLength(1);
		const settled = page.search(/startupSettled\s*=\s*true/);
		expect(settled, 'the startup onMount sets startupSettled = true').toBeGreaterThan(-1);
		expect(calls[0]!, 'after the root and the restored tabs are in place').toBeGreaterThan(settled);
		expect(page.slice(settled, calls[0]!), 'in the same startup onMount (it runs once)').not.toMatch(/\bonMount\(|\$effect\(/);
	});

	it('no second way to a tmux or claude-attach tab in the page', () => {
		const page = code(DOCUMENT_PAGE);
		expect(count(page, /workspace\.newTmuxTab\(/g)).toBe(1);
		expect(functionBody(page, 'openTmuxTab') ?? '').toContain('workspace.newTmuxTab(');
		expect(count(page, /workspace\.newClaudeAttachTab\(/g)).toBe(1);
		expect(functionBody(page, 'openClaudeAttachTab') ?? '').toContain('workspace.newClaudeAttachTab(');
		expect(page).not.toContain('agent_panel_open');
		expect(page).not.toContain('claude_attach_open');
	});
});

// ---------------------------------------------------------------------------
// 周回4 — 行き先の窓が行を出せなかったとき(agent_panel_open の答えが nothing)の 1 行
// ---------------------------------------------------------------------------

describe('AC-103-4 (周回4): a row the window of its root cannot show (a worktree outside the repository) is told in one line', () => {
	// 要件106 の R4(2026-12-11 由谷承認)で文言を改めた: 要件103 周回4 の `Not running under this folder (em dash) it can't be shown here.` →
	// `This session can't be shown here.`。em dash の確かめは外し、ASCII だけ・1 行・`.` で終わる確かめにした。
	it('the words, letter for letter: printable ASCII only, a plain apostrophe, one line, a full stop at the end', () => {
		expect(NOT_UNDER_THIS_FOLDER_NOTICE).toBe("This session can't be shown here.");
		expect(NOT_UNDER_THIS_FOLDER_NOTICE).toBe(NOT_UNDER_THIS_FOLDER);
		const text = String(NOT_UNDER_THIS_FOLDER_NOTICE);
		const outsideAscii = [...text].filter((c) => c.codePointAt(0)! > 0x7e || c.codePointAt(0)! < 0x20);
		expect(outsideAscii.map((c) => c.codePointAt(0)!.toString(16)), 'no character outside printable ASCII (no em dash any more)').toEqual([]);
		expect(text, "the apostrophe is U+0027, as in Rust's line").toContain("can't");
		expect(text).not.toMatch(/[\u2018\u2019]/);
		expect(text, 'one line: no line break, no space at either end').toBe(text.trim());
		expect(text).not.toMatch(/[\r\n\t]/);
		expect(text.endsWith('.')).toBe(true);
	});

	// 要件106 の R4: 「`— it can't be shown here.` で終わる」確かめは外した(`.` で終わることは上の 1 本が見る)。Rust の 1 行が変わらないことはそのまま見る。
	it("the line of 要件102 (Rust's `Running in <place> — it can't be shown here.`) stays as it was, and Rust does not write the page's line", () => {
		// Rust writes the em dash as an escape (or as the character): its own line is not changed by 要件106.
		const rust = readFileSync(resolve(REPO, 'src-tauri/src/agent_panel/mod.rs'), 'utf8');
		expect(rust, 'agent_panel::cannot_show_message still ends with these words').toMatch(/Running in \{place\} (?:\\u\{2014\}|\u2014) it can't be shown here\./);
		expect(rust, 'the new line is the page\'s: Rust does not write it').not.toContain(NOT_UNDER_WORDS);
	});

	it('agent-root.ts exports it as a plain constant, and the words are written there once and nowhere else in the front-end code', () => {
		const src = code(ROOT_MODULE);
		expect(src, 'export const NOT_UNDER_THIS_FOLDER_NOTICE = "…"').toMatch(/export\s+const\s+NOT_UNDER_THIS_FOLDER_NOTICE\s*(?::\s*string\s*)?=\s*['"`]/);
		expect(count(src, /This session can't be shown here\./g), 'written once in agent-root.ts').toBe(1);
		const holders = frontEndSources()
			.filter(([, text]) => text.includes(NOT_UNDER_WORDS) || /This session can't be shown/i.test(text))
			.map(([rel]) => rel);
		expect(holders, 'the words live in agent-root.ts only (the page, the panel and the opener use the constant or know nothing of it)').toEqual([ROOT_MODULE]);
		// The module stays what it was: values and pure functions (the scan above); the Agents window may import it.
		for (const needle of ['invoke', 'listen(', '$lib/ipc', '$lib/events', '@tauri-apps', 'agent_panel_open']) {
			expect(src, `${ROOT_MODULE} must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
	});

	it('the document page: the "nothing" door of openRowFromAgentsWindow tells the line through showAgentsNotice(NOT_UNDER_THIS_FOLDER_NOTICE)', () => {
		const page = code(DOCUMENT_PAGE);
		expect(page, 'the page takes the words from agent-root.ts').toMatch(/import\s*\{[^}]*\bNOT_UNDER_THIS_FOLDER_NOTICE\b[^}]*\}\s*from\s*'\$lib\/agents\/agent-root'/);
		const body = functionBody(page, 'openRowFromAgentsWindow');
		expect(body, '+page.svelte must define function openRowFromAgentsWindow(key)').not.toBeNull();
		// 最初の 2 文は変えない(戻れる Dashboard を閉じる → 選択画面・root なしなら何もしない)。
		expect(body!, 'the first two statements are as they were').toMatch(new RegExp(`^\\{\\s*${LEAVE_DASHBOARD}\\s*${WINDOW_GUARD}`));
		const at = body!.indexOf('openAgentRow(');
		expect(at, 'openRowFromAgentsWindow calls openAgentRow').toBeGreaterThan(-1);
		const args = balanced(body!, at);
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)): Agents の窓の右クリックの Open and Detach Others が
		// detach を行き先の窓まで運ぶので、2 つめの引数は渡ってきた detachOthers(押下・Open では false のまま)。
		expect(args, 'the key and the detach as they came (a press and Open detach nobody; Open and Detach Others does)').toMatch(/^\(\s*key\s*,\s*detachOthers\s*,/);

		const nothing = handlerValue(args, 'onNothing');
		expect(nothing, 'the handlers carry `onNothing: () => …`').not.toBeNull();
		expect(nothing!, 'the door takes no argument (Rust hands nothing over with a "nothing")').toMatch(/^(?:async\s*)?\(\s*\)\s*=>/);
		expect(count(nothing!, /\bshowAgentsNotice\s*\(/g), 'it tells one line').toBe(1);
		expect(nothing!, 'showAgentsNotice(NOT_UNDER_THIS_FOLDER_NOTICE): the words of the constant, the way of a notice').toMatch(/\bshowAgentsNotice\(\s*NOT_UNDER_THIS_FOLDER_NOTICE\s*\)/);
		// No words of its own, no way of its own to a tab, to Rust or to the panel, and the key goes nowhere.
		for (const needle of ["'", '"', '`', 'openTmuxTab', 'openClaudeAttachTab', 'invoke', 'workspace.', 'closeDashboard', 'revealPanel(', 'showNotice(', 'sessionsPanel', 'agentsPanel']) {
			expect(nothing!, `the "nothing" door must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
		expect(nothing!, 'the line does not carry the key').not.toMatch(/\bkey\b/);

		// The three doors of 周回2 are as they were.
		expect(handlerValue(args, 'onOpenTmux') ?? '', 'a tmux row still opens through openTmuxTab').toMatch(/\bopenTmuxTab\b/);
		expect(handlerValue(args, 'onOpenAttach') ?? '', 'a background row still opens through openClaudeAttachTab').toMatch(/\bopenClaudeAttachTab\b/);
		const notice = handlerValue(args, 'onNotice');
		expect(notice, 'the handlers carry onNotice').not.toBeNull();
		expect(notice!, 'a notice goes to the same function').toMatch(/\bshowAgentsNotice\b/);
		expect(notice!, 'a notice shows the text Rust wrote, not the constant').not.toContain('NOT_UNDER_THIS_FOLDER_NOTICE');
	});

	it('showAgentsNotice is the one way to the line: reveal the Agents panel, draw, showNotice(text) — as it was', () => {
		const page = code(DOCUMENT_PAGE);
		const param = page.match(/(?:async\s+)?function\s+showAgentsNotice\s*\(\s*(\w+)\s*:\s*string\s*\)/)?.[1];
		expect(param, '+page.svelte declares function showAgentsNotice(text: string)').toBeDefined();
		const body = functionBody(page, 'showAgentsNotice');
		expect(body).not.toBeNull();
		// 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約1): 1 行を出すパネルは Sessions のパネル。前= revealPanel('agents')・agentsPanel?.showNotice・後= revealPanel('sessions')・sessionsPanel?.showNotice。
		const reveal = body!.search(/revealPanel\(\s*'sessions'\s*\)/);
		expect(reveal, "revealPanel('sessions'): a hidden panel is shown for the line").toBeGreaterThan(-1);
		const rest = body!.slice(reveal);
		const show = rest.search(new RegExp(`sessionsPanel\\s*\\??\\.\\s*showNotice\\(\\s*${param}\\s*\\)`));
		expect(show, 'then sessionsPanel?.showNotice(<the text it was given>)').toBeGreaterThan(-1);
		expect(rest.slice(0, show), 'the panel is drawn in between (await tick())').toMatch(/\btick\(\s*\)/);
		expect(body!, 'the function knows no words: the text is its argument').not.toContain('NOT_UNDER_THIS_FOLDER_NOTICE');
		for (const needle of ["revealPanel('tmux')", 'invoke(', 'invoke<', 'workspace.', 'openTmuxTab(', 'openClaudeAttachTab(']) {
			expect(body!, `showAgentsNotice must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
	});

	it('the line is told from the two doors only (a notice, a "nothing"): the constant and showAgentsNotice are used nowhere else', () => {
		const page = code(DOCUMENT_PAGE);
		const body = functionBody(page, 'openRowFromAgentsWindow');
		expect(body).not.toBeNull();
		const at = body!.indexOf('openAgentRow(');
		expect(at).toBeGreaterThan(-1);
		const args = balanced(body!, at);
		const nothing = handlerValue(args, 'onNothing') ?? '';
		const notice = handlerValue(args, 'onNotice') ?? '';
		// The constant: its import and the one use.
		expect(count(page, /\bNOT_UNDER_THIS_FOLDER_NOTICE\b/g), 'the constant is in the page twice: the import and the "nothing" door').toBe(2);
		expect(count(nothing, /\bNOT_UNDER_THIS_FOLDER_NOTICE\b/g)).toBe(1);
		const users = frontEndSources()
			.filter(([, text]) => /\bNOT_UNDER_THIS_FOLDER_NOTICE\b/.test(text))
			.map(([rel]) => rel)
			.sort();
		expect(users, 'the constant is defined in agent-root.ts and used by the document page only (not the panel, the opener or the Agents window)').toEqual([DOCUMENT_PAGE, ROOT_MODULE].sort());
		// showAgentsNotice: its declaration, and one mention in each of the two doors — so a hidden panel is shown for
		// these two answers only (a tmux or Background row opens its tab with the panel left hidden: G5 of the device gate).
		expect(count(page, /\bshowAgentsNotice\b/g), 'showAgentsNotice: declared once, used by onNotice and onNothing').toBe(3);
		expect(count(page, /function\s+showAgentsNotice\s*\(/g)).toBe(1);
		expect(count(notice, /\bshowAgentsNotice\b/g), 'once in the notice door').toBe(1);
		expect(count(nothing, /\bshowAgentsNotice\b/g), 'once in the "nothing" door').toBe(1);
		// Nothing touches the panel before openAgentRow has answered.
		const before = body!.slice(0, at);
		expect(before).not.toContain('showAgentsNotice');
		expect(before).not.toContain('revealPanel(');
	});

	it('the door is handed over by the document page only: the Agents panel passes none (要件102 as it was), the Agents window knows nothing of it', () => {
		// パネル: open() が渡すのは今の 3 つ。`onNothing` も定数もこのファイルに無い(パネルで押した行が一覧から消えていたら、今までどおり何も出さない)。
		const panel = code(PANEL);
		expect(panel, `src/${PANEL} exists`).not.toBe('');
		expect(panel, 'the panel hands over no "nothing" door').not.toContain('onNothing');
		expect(panel, 'the panel does not know the words').not.toContain('NOT_UNDER_THIS_FOLDER_NOTICE');
		const open = functionBody(panel, 'open');
		expect(open, 'the panel keeps function open(key, detachOthers)').not.toBeNull();
		const openAt = open!.indexOf('openAgentRow(');
		expect(openAt, 'open() calls openAgentRow').toBeGreaterThan(-1);
		const panelArgs = balanced(open!, openAt);
		expect(panelArgs).toMatch(/^\(\s*key\s*,\s*detachOthers\s*,/);
		for (const name of ['onOpenTmux', 'onOpenAttach', 'onNotice']) expect(panelArgs, `open() still hands over ${name}`).toMatch(new RegExp(`\\b${name}\\s*:`));
		expect(handlerValue(panelArgs, 'onNothing'), 'open() hands over no onNothing').toBeNull();
		// Agents の窓: 定数も口も使わない(1 行は文書の窓のもの)。
		for (const rel of [AGENTS_PAGE, VIEW]) {
			const src = code(rel);
			expect(src, `src/${rel} exists`).not.toBe('');
			expect(src, `${rel} must not contain onNothing`).not.toContain('onNothing');
			expect(src, `${rel} must not use the line`).not.toContain('NOT_UNDER_THIS_FOLDER_NOTICE');
		}
		// 口を書くのは 2 つのファイルだけ: 口の定義と呼ぶ所(opener)・渡す所(文書の窓のページの 1 か所)。
		const holders = frontEndSources()
			.filter(([, text]) => /\bonNothing\b/.test(text))
			.map(([rel]) => rel)
			.sort();
		expect(holders, 'onNothing is written in the opener (the door) and in the document page (the one caller that hands it over)').toEqual([OPENER, DOCUMENT_PAGE].sort());
		expect(count(code(DOCUMENT_PAGE), /\bonNothing\b/g), 'handed over from one place in the page').toBe(1);
		const opener = code(OPENER);
		expect(opener, 'AgentRowOpenHandlers: onNothing?: () => void').toMatch(/\bonNothing\?\s*:\s*\(\s*\)\s*=>\s*void/);
		expect(opener, 'the opener knows no words: the caller decides what a "nothing" says').not.toContain('NOT_UNDER_THIS_FOLDER_NOTICE');
		expect(count(opener, /agent_panel_open/g), "still one door to Rust: 'agent_panel_open' once").toBe(1);
	});
});
