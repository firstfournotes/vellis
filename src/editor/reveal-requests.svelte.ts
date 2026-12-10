/**
 * 要件76 ステージ2(AC-76-35): 「uri の文書を開いたら(表にしたら)この位置へ跳ぶ」の一度だけの頼み。
 *
 * 積むのはページ(ターミナルのリンクを開くとき=コードのファイルと plain text だけ)。取るのは CodeEditor の面のうち
 * フォーカス中のグループの表のもの(focused)。取った頼みは消えるので、あとで同じタブを表にし直しても跳ばない。
 * stores に依存しない。$state(SvelteMap)で持つので、$effect の中で peek すれば頼みが来たときに走り直す。
 */
import { SvelteMap } from 'svelte/reactivity';
import type { TextPosition } from './line-position';

const pending = new SvelteMap<string, TextPosition>();

export const revealRequests = {
	/** uri の文書を開いたら(表にしたら)この位置へ跳ぶ、を頼む。同じ uri の前の頼みは上書き。 */
	request(uri: string, position: TextPosition): void {
		pending.set(uri, { ...position });
	},
	/** uri の頼み(無ければ null)。 */
	peek(uri: string): TextPosition | null {
		return pending.get(uri) ?? null;
	},
	/** uri の頼みを取り出して消す(無ければ null)。 */
	take(uri: string): TextPosition | null {
		const position = pending.get(uri) ?? null;
		if (position !== null) pending.delete(uri);
		return position;
	},
	/** 全部消す。 */
	clear(): void {
		pending.clear();
	},
};
