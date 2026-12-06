/**
 * アプリの中のドラッグのセッション(要件92 第4段・(p) 確定・起案時判断 (aj)(am))。
 *
 * ドラッグは HTML5 の DnD を使わず、ポインタの追跡で作る(印を自分で描ける・Escape と窓の外を自分で決められる・Option で
 * カーソルが OS のコピーに化けない・`drag_drop_enabled = false` の下で dataTransfer に頼らない)。掴む側(タブ・パネルの見出し・
 * ツリーの行)は 3 px 動いたら `start(payload)` を呼ぶ。受ける側(MainArea・Sidebar)は `addReceiver` で登録しておく。
 *
 * セッションの間だけ、ここが窓の pointermove / pointerup / pointercancel / Escape を受け、受ける側へ配る:
 * - pointermove → 各受け手の `move`(印を描く)
 * - pointerup → 受け手の `drop` を順に呼び、最初に受けた 1 つで終わる。どれも受けなければ何もしない((aj) 外で離す)
 * - pointercancel・Escape・窓のフォーカスが外れる → 何もせず終わる
 * 終わると各受け手の `leave`(印を消す)。掴む側と受ける側が別の部品でも、離したときの順序に左右されない(配るのはここ 1 か所)。
 */
import type { GroupId, TabId } from '$lib/layout/tabs';
import type { PanelId, Side } from '$lib/layout/panel-registry';
import { DRAG_THRESHOLD } from '$lib/layout/drop-target';

export type DragPayload =
	| { kind: 'tab'; tabId: TabId; groupId: GroupId }
	| { kind: 'panel'; panelId: PanelId; side: Side }
	| { kind: 'tree'; uri: string; entryKind: 'file' | 'dir' };

export interface DragPoint {
	x: number;
	y: number;
}

/** 受ける側(MainArea・Sidebar)。自分の受ける種類でなければ何もしない(drop は false)。 */
export interface DropReceiver {
	/** ポインタが動いた(印を描き直す)。 */
	move(payload: DragPayload, point: DragPoint): void;
	/** 離した。受けたら true(以降の受け手には配らない)。 */
	drop(payload: DragPayload, point: DragPoint, event: PointerEvent): boolean;
	/** セッションが終わった(印を消す)。 */
	leave(): void;
}

class DragSession {
	#current = $state.raw<DragPayload | null>(null);
	#receivers = new Set<DropReceiver>();
	#detach: (() => void) | null = null;

	/** 今のセッションの掴んだもの(無ければ null)。 */
	get current(): DragPayload | null {
		return this.#current;
	}

	/** セッションを始める(前のセッションがあれば終わらせてから)。 */
	start(payload: DragPayload): void {
		this.end();
		this.#current = payload;
		this.#attach();
	}

	/** セッションを終える(何も適用しない)。何度呼んでもよい。 */
	end(): void {
		const had = this.#current !== null || this.#detach !== null;
		this.#detach?.();
		this.#detach = null;
		this.#current = null;
		if (!had) return;
		for (const receiver of [...this.#receivers]) receiver.leave();
	}

	/** 受ける側を登録する。戻りの関数で外す。 */
	addReceiver(receiver: DropReceiver): () => void {
		this.#receivers.add(receiver);
		return () => {
			this.#receivers.delete(receiver);
		};
	}

	#attach(): void {
		if (typeof window === 'undefined') return;
		const pointOf = (event: PointerEvent): DragPoint => ({ x: event.clientX, y: event.clientY });
		const onMove = (event: PointerEvent) => {
			const payload = this.#current;
			if (!payload) return;
			const point = pointOf(event);
			for (const receiver of [...this.#receivers]) receiver.move(payload, point);
		};
		const onUp = (event: PointerEvent) => {
			const payload = this.#current;
			if (!payload) return;
			const point = pointOf(event);
			for (const receiver of [...this.#receivers]) {
				if (receiver.drop(payload, point, event)) break;
			}
			this.end();
		};
		const onCancel = () => this.end();
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			// ドラッグの間の Escape は取り消しだけ(検索の欄を閉じるなど、他の Escape には回さない)。
			event.preventDefault();
			event.stopPropagation();
			this.end();
		};
		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', onUp);
		window.addEventListener('pointercancel', onCancel);
		window.addEventListener('keydown', onKeyDown, true);
		window.addEventListener('blur', onCancel);
		this.#detach = () => {
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			window.removeEventListener('pointercancel', onCancel);
			window.removeEventListener('keydown', onKeyDown, true);
			window.removeEventListener('blur', onCancel);
		};
	}
}

export const dragSession = new DragSession();

/**
 * 掴む側の押し始めの追跡(タブ・パネルの見出し・ツリーの行で共通)。左ボタンで押してから `threshold` px 動いたら `onStart` を
 * 呼ぶ(その時点の pointermove を渡す)。離す・取り消すまでに動かなければ何もしない(クリックのまま)。戻りの関数で追跡を外す。
 * `accept` が偽を返す動きは始めない(パネルの見出しの縦の動き=境目のドラッグ)。
 */
export function trackPress(
	down: PointerEvent,
	onStart: (move: PointerEvent) => void,
	options: { threshold?: number; accept?: (dx: number, dy: number) => boolean } = {}
): () => void {
	const threshold = options.threshold ?? DRAG_THRESHOLD;
	const startX = down.clientX;
	const startY = down.clientY;
	const stop = () => {
		window.removeEventListener('pointermove', onMove);
		window.removeEventListener('pointerup', stop);
		window.removeEventListener('pointercancel', stop);
	};
	const onMove = (event: PointerEvent) => {
		const dx = event.clientX - startX;
		const dy = event.clientY - startY;
		if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return;
		stop();
		if (options.accept && !options.accept(dx, dy)) return;
		onStart(event);
	};
	window.addEventListener('pointermove', onMove);
	window.addEventListener('pointerup', stop);
	window.addEventListener('pointercancel', stop);
	return stop;
}

/**
 * 離した(pointerup / pointercancel)後のクリックが配られ終わってから `fn` を呼ぶ(1 回だけ)。ドラッグにした押しの click を飲む印を、
 * click が来なかったとき(捕まえられずに外で離した)にも残さないため(照合 P3-4)。
 */
export function afterRelease(fn: () => void): void {
	if (typeof window === 'undefined') return;
	const done = () => {
		window.removeEventListener('pointerup', done, true);
		window.removeEventListener('pointercancel', done, true);
		setTimeout(fn, 0);
	};
	window.addEventListener('pointerup', done, true);
	window.addEventListener('pointercancel', done, true);
}
