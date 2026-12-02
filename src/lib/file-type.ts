/**
 * File-type classification and the display dispatch built on it (要件#2).
 *
 * 「表示可能なテキストファイルはプレーンテキストとしてそのまま表示する」
 *
 * Classification uses only the last extension of the final `/` segment, so a
 * path, a bare base name and a `file://` URI all behave the same and dots in
 * directory names (`/home/user.name/Makefile`) are never mistaken for one.
 *
 * Unknown extensions fall back to `text`: the read layer (`open_document`)
 * already rejects non-UTF-8 payloads (`FsError::InvalidUtf8`) and files over
 * 10MB (`FileTooLarge`), so it — not this table — has the final say on whether
 * a file is displayable. The binary list below is a block list of formats that
 * are known to be pointless (or noisy) to open as text.
 */
import { render } from '../markdown/renderer';
import type { SourceIndex } from '../markdown/types';
import { highlightCode } from './code-highlight';
import { languageForFile } from './code-language';
import { buildSrcdoc, type SrcdocLinks } from './html-viewer';
import { toAssetUri } from './uri';

export type FileType =
	| 'markdown'
	| 'html'
	| 'text'
	| 'image'
	| 'model3d'
	| 'video'
	| 'audio'
	| 'pdf'
	| 'binary';

/** Rendered by the Markdown pipeline. Mirrors `looks_like_markdown` (Rust). */
const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx']);

/**
 * Shown rendered in a sandboxed iframe instead of as source (要件#8).
 * Only these two: `xhtml` stays text.
 */
const HTML_EXTENSIONS = new Set(['html', 'htm']);

/**
 * Shown as a rendered image instead of source or a placeholder (要件#16).
 *
 * The eight raster formats plus `svg`: every one of them is drawable by
 * WKWebView / WebView2 / WebKitGTK alike. `tiff` / `tif` / `heic` stay in the
 * binary list on purpose — macOS draws them, other platforms do not, and this
 * table should not carry platform-dependent entries (docs/image-viewing.md §4.1).
 */
const IMAGE_EXTENSIONS = new Set([
	'png',
	'jpg',
	'jpeg',
	'gif',
	'webp',
	'avif',
	'bmp',
	'ico',
	// SVG is both an image and UTF-8 XML source: it is shown as an image by
	// default and can be toggled to its source (要件#16 ③).
	'svg',
]);

/**
 * Shown as an interactive 3D scene instead of a binary placeholder (要件#23・#57・#58).
 *
 * The formats three.js reads directly: STL (ASCII / binary alike), 3MF (a ZIP
 * of XML), OBJ (Wavefront text — 要件#57 ①) and PLY (要件#58 ①; ASCII and both
 * binary byte orders, point clouds as well as meshes). OBJ and ASCII PLY are
 * text, but a 3D file is more useful as a 3D scene than as source, so they join
 * the group rather than falling back to plain text (the same call as ASCII STL).
 * STEP is deliberately absent — it is a B-rep format that needs a CAD kernel
 * to tessellate (docs/archives/3d-model-viewing.md §4). Other point-cloud containers
 * (.pcd / .xyz / .e57 / .las) stay out of scope (要件#58 スコープ).
 */
const MODEL3D_EXTENSIONS = new Set(['stl', '3mf', 'obj', 'ply']);

/**
 * 動画(要件#28)。バイナリのプレースホルダではなく `VideoViewer` へ回す5種。
 *
 * mp4 / mov / webm は WebKit がそのままデコードするのでインライン再生でき、
 * mkv / avi はデコーダが無いので「既定アプリで開く」へ誘導するプレースホルダに
 * なる — が、その出し分けは表示側(`video-viewing.ts` の `videoViewMode`)の
 * 持ち場で、分類はどちらも `video`。
 */
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'mkv', 'avi']);

/**
 * 音声(要件#50)。バイナリのプレースホルダではなく `AudioViewer` へ回す3種。
 *
 * flac / ogg は WebKit の対応が版依存なので `binary` に据え置く — 「対応と
 * 言った形式が黙って無音になる」ことを避ける(要件#28 で mkv/avi を
 * プレースホルダにしたのと同じ筋)。ssh リモートもここを通り、再生できるか
 * どうかの出し分けは表示側(`audio-viewing.ts` の `audioViewMode`)の持ち場。
 */
const AUDIO_EXTENSIONS = new Set(['wav', 'mp3', 'm4a']);

/**
 * PDF(要件#29)。バイナリのプレースホルダではなく `PdfViewer` へ回す唯一の拡張子。
 *
 * WKWebView が PDF を自前で描けることは実機プローブで確認済み(docs/archives/pdf-viewing.md
 * §7 の追記=案A 確定)なので、描画も依存も持たずに `<iframe>` へ渡す。ssh リモートは
 * 初版の対象外だが分類はここ — プレースホルダの出し分けは表示側(`pdf-viewing.ts` の
 * `pdfViewMode`)の持ち場で、動画(mkv/avi)と同じ整理。
 */
const PDF_EXTENSIONS = new Set(['pdf']);

/** Never opened as text. Everything not listed here is treated as text. */
const BINARY_EXTENSIONS = new Set([
	// image formats no WebView draws portably — deliberately kept out of the
	// image list above (要件#16 / docs/image-viewing.md §4.1)
	'tiff',
	'tif',
	'heic',
	// documents / archives(pdf は PdfViewer へ移した=要件#29)
	'zip',
	'gz',
	'bz2',
	'xz',
	'7z',
	'rar',
	'tar',
	'doc',
	'docx',
	'xls',
	'xlsx',
	'ppt',
	'pptx',
	// executables / objects
	'exe',
	'dll',
	'so',
	'dylib',
	'bin',
	'wasm',
	'class',
	'jar',
	'pyc',
	// fonts
	'woff',
	'woff2',
	'ttf',
	'otf',
	'eot',
	// media(動画5種は video へ・wav/mp3/m4a は audio へ移した=要件#28 / #50。
	// ここに残るのは WebKit の対応が版依存の2種)
	'flac',
	'ogg',
	// databases / disk images
	'sqlite',
	'db',
	'dmg',
	'iso',
]);

/**
 * Lowercased last extension of the final path segment, or `''` when there is
 * none (`Makefile`) or the only dot is the leading one (`.gitignore`).
 */
function extensionOf(nameOrUri: string): string {
	const segment = nameOrUri.slice(nameOrUri.lastIndexOf('/') + 1);
	const dot = segment.lastIndexOf('.');
	if (dot <= 0) return '';
	return segment.slice(dot + 1).toLowerCase();
}

/** Classify a base name, path or URI for display purposes. */
export function detectFileType(nameOrUri: string): FileType {
	const ext = extensionOf(nameOrUri);
	if (MARKDOWN_EXTENSIONS.has(ext)) return 'markdown';
	if (HTML_EXTENSIONS.has(ext)) return 'html';
	if (IMAGE_EXTENSIONS.has(ext)) return 'image';
	if (MODEL3D_EXTENSIONS.has(ext)) return 'model3d';
	if (VIDEO_EXTENSIONS.has(ext)) return 'video';
	if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
	if (PDF_EXTENSIONS.has(ext)) return 'pdf';
	if (BINARY_EXTENSIONS.has(ext)) return 'binary';
	return 'text';
}

const ESCAPES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
};

function escapeHtml(source: string): string {
	return source.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/**
 * Verbatim plain-text body: one escaped `<pre>` block, no Markdown parsing.
 * The newline right after `<pre>` is dropped by the HTML parser, so a source
 * that itself starts with a newline still round-trips through `textContent`.
 */
export function renderPlainText(content: string): string {
	return `<pre class="vellis-plaintext">\n${escapeHtml(content)}</pre>`;
}

/** Shown instead of the body for files that are not displayable as text. */
const BINARY_PLACEHOLDER =
	'<p class="vellis-unsupported">This file cannot be displayed (binary format).</p>';

export interface DisplayResult {
	html: string;
	/** Non-null only for Markdown: plain text has no source map. */
	index: SourceIndex | null;
	/**
	 * Present only for HTML files: the body of the sandboxed preview iframe
	 * (要件#8). Its presence is what tells the page to use `HtmlViewer`.
	 */
	srcdoc?: string;
	/**
	 * Present only for image files: the `vellis-asset:` URI to put on `<img src>`
	 * (要件#16). Its presence is what tells the page to use `ImageViewer`, the
	 * same way `srcdoc` selects `HtmlViewer`.
	 */
	imageSrc?: string;
	/**
	 * Present only for 3D model files: the `vellis-asset:` URI `ModelViewer`
	 * fetches the mesh from (要件#23). Its presence is what selects the 3D
	 * viewer, exactly as `srcdoc` selects `HtmlViewer` and `imageSrc` the
	 * `ImageViewer` — the bytes never travel through the document payload.
	 */
	modelSrc?: string;
	/**
	 * Present only for video files: the `vellis-asset:` URI `VideoViewer` puts on
	 * `<video src>` (要件#28). Its presence selects the video viewer, the same way
	 * `srcdoc` selects `HtmlViewer`. Non-playable containers (mkv / avi) and ssh
	 * remotes carry it too — the viewer shows a placeholder instead of a player,
	 * and that decision belongs to `videoViewMode` (`$lib/video-viewing`).
	 */
	videoSrc?: string;
	/**
	 * Present only for audio files: the `vellis-asset:` URI `AudioViewer` puts on
	 * `<audio src>` (要件#50). Its presence selects the audio viewer, the same way
	 * `videoSrc` selects `VideoViewer`. ssh remotes carry it too — the viewer shows
	 * a placeholder instead of a player, and that decision belongs to
	 * `audioViewMode` (`$lib/audio-viewing`).
	 */
	audioSrc?: string;
	/**
	 * Present only for PDF files: the `vellis-asset:` URI `PdfViewer` puts on the
	 * `<iframe src>` WKWebView renders natively (要件#29). Its presence selects the
	 * PDF viewer, the same way `srcdoc` selects `HtmlViewer`. ssh remotes carry it
	 * too — the viewer shows a placeholder instead of the document, and that
	 * decision belongs to `pdfViewMode` (`$lib/pdf-viewing`).
	 */
	pdfSrc?: string;
}

/**
 * Produce the viewer body for a document, dispatching on its file type:
 * Markdown goes through the unified pipeline, HTML is handed to the sandboxed
 * iframe instead of the `{@html}` path, images are handed to `<img>` as an
 * asset URI, text is shown as-is (code files syntax-highlighted — 要件#69),
 * and binary content is withheld (never thrown — the caller may still hold
 * the payload).
 *
 * `zoom` only reaches HTML (要件#36 ⑥): the sandboxed preview can only be
 * zoomed by rebuilding its `srcdoc`, while Markdown and plain text are zoomed
 * by the viewer element itself and so do not depend on this render at all.
 *
 * `codeTheme` is the Shiki theme for Markdown fences and code files, chosen by
 * the window from the current theme and mode (要件#56 契約 3). Omitted: the
 * Default theme's light one.
 *
 * `links` also only reaches HTML: the window's token that makes the preview's
 * links clickable (要件#88). Left out, the links stay inert.
 */
export async function renderForDisplay(
	uri: string,
	content: string,
	zoom?: number,
	codeTheme?: string,
	links?: SrcdocLinks,
): Promise<DisplayResult> {
	switch (detectFileType(uri)) {
		case 'markdown':
			return await render(content, uri, { codeTheme });
		case 'html':
			return { html: '', index: null, srcdoc: buildSrcdoc(content, uri, zoom, links) };
		case 'image':
			// The body never carries the file itself: the protocol handler reads the
			// bytes when `<img>` fetches the asset URI (要件#16 ②⑦). SVG source is
			// still in `content` — `ImageViewer` shows it on the source toggle —
			// but it does not go through the `{@html}` path either.
			// `toImageSrc` is this same conversion, imported straight from `uri.ts`
			// to keep `image-viewing.ts` off this module's import cycle.
			return { html: '', index: null, imageSrc: toAssetUri(uri) };
		case 'model3d':
			// 画像と同じ形: 本体バイトは本文に載せず、`ModelViewer` が asset URI から
			// 取ってパースする(要件#23 ②③)。`content` は空(読まない経路=
			// `open_binary_document` を通っている)。
			return { html: '', index: null, modelSrc: toAssetUri(uri) };
		case 'video':
			// 画像・3D と同じ形: 本体バイトは本文に載せず、`<video src>` が asset URI を
			// 取りに行く(要件#28 ②)。`content` は空(`open_binary_document` 経由)。
			// インライン再生できないコンテナ・ssh もここを通り、プレースホルダの
			// 出し分けは `videoViewMode` が引き受ける。
			return { html: '', index: null, videoSrc: toAssetUri(uri) };
		case 'audio':
			// 動画と同じ形: 本体バイトは本文に載せず、`<audio src>` が asset URI を
			// 取りに行く(要件#50 契約①)。`content` は空(`open_binary_document` 経由)。
			// ssh もここを通り、プレースホルダの出し分けは `audioViewMode` が引き受ける。
			return { html: '', index: null, audioSrc: toAssetUri(uri) };
		case 'pdf':
			// 動画と同じ形: 本体バイトは本文に載せず、`<iframe src>` が asset URI を
			// 取りに行き、描画は WKWebView のネイティブ PDF ビューアが行う(要件#29)。
			// `content` は空(`open_binary_document` 経由)。ssh もここを通り、
			// プレースホルダの出し分けは `pdfViewMode` が引き受ける。
			return { html: '', index: null, pdfSrc: toAssetUri(uri) };
		case 'binary':
			return { html: BINARY_PLACEHOLDER, index: null };
		default: {
			// 言語の決まるコードのファイルは色付き(要件#69)。上限超え・失敗はプレーン。
			const lang = languageForFile(uri);
			const highlighted = lang ? await highlightCode(content, lang, codeTheme) : null;
			return { html: highlighted ?? renderPlainText(content), index: null };
		}
	}
}
