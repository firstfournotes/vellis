/**
 * その場編集の純関数 VM(要件#48)。
 *
 * 「閲覧専用(FR-02)撤廃の第1段」を支える判断を、状態(`WindowState`)にも
 * DOM(`Viewer`)にも依存しない純関数へ集めた置き場。`image-viewing.ts` の
 * `svgViewMode` と同じ整理で、「いま何ができるか / 届いた変更をどう扱うか」を
 * ここが決め、呼ぶ側は結果を状態と画面へ移すだけにする。
 *
 * 残る判断(要件#74 第2段 2-5 で今の編集の分は撤去した):
 * - `canEnterEdit` — 編集できる種別と root(契約①②)
 * - `isDirty` — バッファと保存済み content の byte 等価(契約④)
 * - `contentHash` — 自己書き込みエコーの抑止と保存の照合(契約⑥・要件#74 契約14)
 *
 * 届いた外部変更の扱い(3 方向マージ・衝突)は面の handle の `applyFileChanged`
 * (要件#74 契約13)の持ち場。
 */
import type { FileType } from './file-type';

/**
 * 編集に入れるファイル種別(契約②)。text はコード・plain text の CodeMirror の面、
 * markdown は ProseMirror の面と raw。html は種別としては入れるが、今は html を編集する面が無い。
 */
export type EditableKind = Extract<FileType, 'text' | 'markdown' | 'html'>;

const EDITABLE_KINDS: ReadonlySet<FileType> = new Set<FileType>(['text', 'markdown', 'html']);

/**
 * この文書を編集モードへ入れてよいか(契約①②)。
 *
 * 画像・3D・動画・PDF・バイナリは編集する面を持たないので不可。
 * SSH root は種別を問わず不可 — 初版の `SshProvider::write_text` は Unsupported で、
 * 保存できない文書を編集させると必ず捨てる編集になる(SSH は読み取り専用のまま)。
 */
export function canEnterEdit(fileType: FileType, uri: string): boolean {
	if (!EDITABLE_KINDS.has(fileType)) return false;
	return !uri.startsWith('ssh://');
}

/**
 * 編集バッファが保存済み content と違うか(契約④)。
 *
 * **正規化しない**のが要点。CRLF を LF へ潰したり BOM を無視したりすると、
 * 「見た目は同じだから dirty ではない」と判断した後の保存で原文の改行や BOM が
 * 壊れる。保存されるのはバッファそのものなので、比較も byte のまま行う。
 */
export function isDirty(buffer: string, saved: string): boolean {
	return buffer !== saved;
}

/**
 * content の同値判定に使う短いハッシュ(契約⑥)。
 *
 * 依存追加なし(契約⑦)なので自前で持つ。FNV-1a と djb2 の 32bit を並走させ、
 * 文字数と合わせて連結する — 単独の 32bit より衝突しにくく、`lastSavedHash` として
 * `WindowState` に持てる短い文字列で済む。用途は「保存した内容がそのまま返って
 * きたか」の判定だけで、暗号学的な強度は要らない(改竄の検知ではない)。
 */
export function contentHash(content: string): string {
	let fnv = 0x811c9dc5;
	let djb = 5381;
	for (let i = 0; i < content.length; i += 1) {
		const code = content.charCodeAt(i);
		fnv = Math.imul(fnv ^ code, 0x01000193) >>> 0;
		djb = (Math.imul(djb, 33) + code) >>> 0;
	}
	return `${content.length.toString(36)}-${fnv.toString(36)}-${djb.toString(36)}`;
}

/** `file_changed` 1件をどう扱うか(契約⑥)。 */
export type FileChangedDecision =
	/** 通常どおり文書を差し替える。 */
	| 'apply'
	/** 自分の保存が返ってきただけ。何もしない(編集 DOM を再レンダーで壊さない)。 */
	| 'ignore-echo'
	/** 編集中の変更と衝突する外部変更。再レンダーせず利用者に選ばせる。 */
	| 'external-conflict';
