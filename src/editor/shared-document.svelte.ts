/**
 * 同じファイルを複数のタブで開いたときの 1 つの文書(要件92 第3段b・契約12 の 2〜4・起案時判断 (w)(ac))。
 *
 * 同じ URI の編集面(CodeEditor・MarkdownEditor。窓の中の pane ごとに 1 つ)をここに登録し、**最初に置かれた面を「主」**にする。
 * - 文書の状態(基準の版・未保存・重なりの帯・保存のハッシュ・取り消しの履歴)は主の面だけが持つ。主でない面の handle は、文書の口
 *   (dirty・text・markSaved・applyFileChanged・reset など)を主へ回す(どの pane から保存しても 1 回の保存・未保存の印は文書のもの)
 * - 打った文字は、打った面が取引をそのまま(CodeMirror は変更・ProseMirror は手順)ほかの面へ送る(`broadcast`)。受けた面は自分の
 *   文書が送り手の取引の前と同じなら同じ取引を当て、違えば送り手の文字列(か文書の塊)に合わせる。1 つの打鍵は面ごとに 1 回の取引
 *   =1 回の描き直し((w))。主は受けた打鍵を自分の履歴に積み、主でない面は積まない
 * - 取り消し(Command + Z / Shift + Command + Z)は、どの面で押しても主の履歴で行う((ac)=文書で 1 つ)。結果はほかの面へ送られる
 * - 主の面が外れる(タブを閉じる・グループを移す)ときは、次の面が主の文書(履歴・基準の版・帯)を引き継ぐ(`adopt`)
 * - スクロール・選択・検索バー・Raw Source は面ごと(契約12 の 3)
 *
 * stores に依存しない(window-state が `isDirty` で読む)。読み手が主の入れ替わりに追従できるよう、登録の変化で版を進める。
 */
import type { FileChangedDecision } from '$lib/document-edit';
import type { DocumentPayload } from '../stores/window-state.svelte';
import type { FileEditorHandle } from './file-editor';

/** 面の種類(同じ種類の面どうしだけが 1 つの文書を共有する)。 */
export type SharedFaceKind = 'text' | 'markdown';

export interface SharedFace<P = unknown> {
	readonly kind: SharedFaceKind;
	/** この面の handle(主でなければ文書の口を主へ回す)。 */
	readonly handle: FileEditorHandle;
	/** ほかの面の取引を受ける。`asPrimary`=この面が主(打鍵なら履歴に積む)。 */
	receive(payload: P, asPrimary: boolean): void;
	/** 主が文書を作り直した(Reload File・Use the File on Disk・同じ文書の開き直し): 主の今の文書に合わせ直す。 */
	resync(primary: SharedFace<P>): void;
	/**
	 * 主の基準の版が変わった(保存・外部変更の取り込み・Keep My Edits・マージ)。主でない面も自分の文書モデルの基準の版を
	 * 合わせる。`saved`=保存の後(Markdown は origin を保存した文字列に付け替える=rekeyAfterSave)。
	 */
	rebase(text: string, saved: boolean): void;
	/** 外れる主の文書(履歴・基準の版・帯)を引き継いで主になる。 */
	adopt(leaving: SharedFace<P>): void;
	/** 主の履歴で取り消す / やり直す(主でない面の Command + Z がここへ来る)。 */
	undo(): boolean;
	redo(): boolean;
}

class SharedDocuments {
	#faces = new Map<string, SharedFace[]>();
	/** 登録の変化(主の入れ替わり)を読み手に届ける。 */
	#version = $state(0);

	#list(uri: string, kind: SharedFaceKind): SharedFace[] {
		return (this.#faces.get(uri) ?? []).filter((face) => face.kind === kind);
	}

	/** 面を置く(最初の面が主)。 */
	join(uri: string, face: SharedFace): void {
		const list = this.#faces.get(uri) ?? [];
		if (list.includes(face)) return;
		this.#faces.set(uri, [...list, face]);
		this.#version += 1;
	}

	/** 面を外す。主が外れるなら、同じ種類の次の面が主の文書を引き継ぐ(外れる面がまだ読めるうちに呼ぶ)。 */
	leave(uri: string, face: SharedFace): void {
		const list = this.#faces.get(uri);
		if (!list || !list.includes(face)) return;
		const wasPrimary = this.#list(uri, face.kind)[0] === face;
		const rest = list.filter((f) => f !== face);
		if (rest.length === 0) this.#faces.delete(uri);
		else this.#faces.set(uri, rest);
		if (wasPrimary) {
			const next = rest.find((f) => f.kind === face.kind);
			if (next) {
				try {
					next.adopt(face);
				} catch (err) {
					console.error('[shared-document] could not hand the document over:', err);
				}
			}
		}
		this.#version += 1;
	}

	/** その URI のその種類の主の面(無ければ undefined)。読むと主の入れ替わりに反応する。 */
	primary(uri: string, kind: SharedFaceKind): SharedFace | undefined {
		void this.#version;
		return this.#list(uri, kind)[0];
	}

	/** その面が主か(登録されていなければ真=ひとりの面)。 */
	isPrimary(uri: string, face: SharedFace): boolean {
		const primary = this.primary(uri, face.kind);
		return primary === undefined || primary === face;
	}

	/** 面の取引をほかの面へ送る(同じ種類だけ。主には `asPrimary`)。 */
	broadcast(uri: string, from: SharedFace, payload: unknown): void {
		const list = this.#list(uri, from.kind);
		const primary = list[0];
		for (const face of list) {
			if (face === from) continue;
			try {
				face.receive(payload, face === primary);
			} catch (err) {
				console.error('[shared-document] could not relay an edit:', err);
			}
		}
	}

	/** 主が文書を作り直したので、ほかの面を合わせ直す。 */
	resyncFollowers(uri: string, primary: SharedFace): void {
		for (const face of this.#list(uri, primary.kind)) {
			if (face === primary) continue;
			try {
				face.resync(primary);
			} catch (err) {
				console.error('[shared-document] could not resync a pane:', err);
			}
		}
	}

	/** 主の基準の版が変わったので、ほかの面の基準の版も合わせる。 */
	rebaseFollowers(uri: string, primary: SharedFace, text: string, saved: boolean): void {
		for (const face of this.#list(uri, primary.kind)) {
			if (face === primary) continue;
			try {
				face.rebase(text, saved);
			} catch (err) {
				console.error('[shared-document] could not rebase a pane:', err);
			}
		}
	}

	/** その URI の面が置かれているか。 */
	has(uri: string): boolean {
		void this.#version;
		return (this.#faces.get(uri)?.length ?? 0) > 0;
	}

	/** その URI の文書の未保存(面が無ければ undefined)。 */
	isDirty(uri: string): boolean | undefined {
		void this.#version;
		const list = this.#faces.get(uri);
		if (!list || list.length === 0) return undefined;
		return list.some((face) => this.#list(uri, face.kind)[0] === face && face.handle.dirty);
	}

	/**
	 * 窓の今の文書でない文書の `file_changed` を、その文書の主の面に当てる(フォーカス中でない pane も描いたまま=第3段b)。
	 * 面が無ければ null(呼ぶ側が覚えた中身と下書きで扱う)。
	 */
	applyFileChanged(payload: DocumentPayload): FileChangedDecision | null {
		const list = this.#faces.get(payload.uri);
		if (!list || list.length === 0) return null;
		let decision: FileChangedDecision | null = null;
		for (const kind of new Set(list.map((face) => face.kind))) {
			decision = this.#list(payload.uri, kind)[0]?.handle.applyFileChanged(payload) ?? decision;
		}
		return decision;
	}
}

export const sharedDocuments = new SharedDocuments();
