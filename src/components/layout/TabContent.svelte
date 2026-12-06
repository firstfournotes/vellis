<!--
	グループの表のタブの中身(要件92 第3段a・契約11 の 1・契約15 の 1・設計記録 §2「TabContent」)。

	第3段a=全部のグループが表のタブの中身を描く(タブを上下・左右に並べて同時に読める)。ビューアと編集面はグループごとに 1 組で、
	ここがそのタブの文書の種類に合うビューアを選ぶ(以前の +page.svelte の viewer-main の中身)。

	- 描く文書は**このタブの文書**。フォーカス中のグループなら窓の今の文書(`windowState.currentDocument`=同じ URI。保存・外の変更の
	  取り込みがそのまま映る)、フォーカス中でないグループなら store の覚え(`workspace.documentOf`)。覚えていなければ
	  `openForDisplay` で開いて覚える(開けなければ要件71 の alert で中身は空)
	- 描画の結果(html / index / srcdoc / 各 src)は、フォーカス中なら窓の描画(ページの描画の流れ=Find・印刷・復元がそれを見る)、
	  フォーカス中でなければこの pane が自分で描く(`renderForDisplay`)
	- メニューのイベント(Find・Raw Source・Show Formatting Toolbar)はフォーカス中の pane の Viewer だけが受ける(`focused`)。保存・
	  印刷・Reload File・ズーム・StatusBar は窓の今の文書(=フォーカス中のグループの表のタブ)が宛先(契約15)
	- 窓の状態に結び付く表示(画像の Fit / Actual Size・SVG のソース・3D のカメラ・動画の素材パネル)はフォーカス中の pane だけが
	  ページと結ぶ。フォーカス中でない pane は自分の値を持つ
	- フォーカス中でない pane に未保存の下書きがあれば、その文字列を描く(フォーカスが戻ると面が下書きを取り込む)
	- 第3段b: 表でない文書のタブも描いたまま残る(MainArea)。`shown`(そのグループの表か)が偽の間、登録簿の `whenHidden` が
	  'suspend' の種類(3D・動画・音声・PDF)は負荷を止める(契約14 の 2: 3D は描かない・動画と音声は一時停止して戻っても再生しない・
	  PDF は読み込まない)。同じ文書の編集面は 1 つの文書を共有する(`src/editor/shared-document.svelte.ts`)
-->
<script lang="ts">
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import Viewer from '../Viewer.svelte';
	import HtmlViewer from '../HtmlViewer.svelte';
	import ImageViewer from '../ImageViewer.svelte';
	import VideoViewer from '../VideoViewer.svelte';
	import AudioViewer from '../AudioViewer.svelte';
	import PdfViewer from '../PdfViewer.svelte';
	import EmptyState from '../EmptyState.svelte';
	import RemovedBanner from './RemovedBanner.svelte';
	import { windowState, type DocumentPayload } from '../../stores/window-state.svelte';
	import { workspace } from '../../stores/workspace.svelte';
	import type { Tab } from '$lib/layout/tabs';
	import { viewOf } from '$lib/layout/tab-view';
	import { detectFileType, renderForDisplay, type DisplayResult } from '$lib/file-type';
	import { listen } from '$lib/events';
	import { MENU_FIND_EVENT } from '$lib/find-in-document';
	import { openFileFailedMessage, openForDisplay } from '$lib/open-document';
	import { imageSrcWithVersion } from '$lib/image-watch';
	import { DEFAULT_ZOOM, isZoomTarget } from '$lib/zoom';
	import { sharedDocuments } from '../../editor/shared-document.svelte';
	import { DEFAULT_SIZE_MODE, DEFAULT_SVG_VIEW_MODE, type ImageSizeMode, type SvgViewMode } from '$lib/image-viewing';
	import type { CameraState } from '$lib/model-camera';
	import type { SrcdocLinks } from '$lib/html-viewer';
	import type { ProvenanceSegment } from '$lib/video-provenance';
	import type { BuiltAnchor } from '../../markdown/selection';

	let {
		tab,
		focused,
		shown = true,
		zoom = DEFAULT_ZOOM,
		codeTheme = 'github-light',
		aiTools = true,
		marksOpen = false,
		onRequestAddMark = () => {},
		onToggleMarks = () => {},
		findRequest = 0,
		findInitialQuery = '',
		findInitialIndex = 0,
		onFindOpenChange,
		htmlFindOpen = false,
		htmlLinks,
		binaryVersion = { uri: '', version: 0 },
		onDisplayedFor,
		imageSizeMode = $bindable(DEFAULT_SIZE_MODE),
		imageSvgViewMode = $bindable(DEFAULT_SVG_VIEW_MODE),
		modelCamera = $bindable(null),
		videoViewer = $bindable(null),
		video = { provenanceOpen: false },
		provenancePanel,
		onViewerPointerDown,
		onViewerPointerUp,
		onViewerContextMenu
	}: {
		/** このグループの表のタブ。 */
		tab: Tab;
		/** このグループがフォーカス中か(メニューのイベント・窓の状態との結び付き)。 */
		focused: boolean;
		/** 要件92 第3段b: このタブがそのグループの表か(偽の間、3D・動画・音声・PDF は負荷を止める=契約14 の 2)。 */
		shown?: boolean;
		/** 本文の倍率(フォーカス中の pane。ページのズームの対象の判定を通した値)。 */
		zoom?: number;
		codeTheme?: string;
		aiTools?: boolean;
		marksOpen?: boolean;
		onRequestAddMark?: (anchor: BuiltAnchor) => void;
		onToggleMarks?: () => void;
		/** 要件#54・#55: ページから届く ⌘F の回数と語・番目(フォーカス中の pane の Viewer だけが受ける)。 */
		findRequest?: number;
		findInitialQuery?: string;
		findInitialIndex?: number;
		onFindOpenChange?: (open: boolean) => void;
		/**
		 * 要件#54・#55: ページからの「フォーカス中の pane の HTML を複製面(Viewer)で探す」頼み(フォルダ横断検索の結果から開いた・
		 * 検索バーを開いたまま別の HTML へ移った)。フォーカス中に偽から真になったとき(と、フォーカス中に置かれたときに真なら)
		 * この pane が複製面へ切り替わる。切り替えの状態そのものは pane が持つ(要件92 第3段a 判断 23)。
		 */
		htmlFindOpen?: boolean;
		/** 要件#88: この窓の HTML の表示のリンクのトークン(フォーカス中でない pane の描画にも使う)。 */
		htmlLinks?: SrcdocLinks;
		/** 要件#22: バイナリの変更の版数(`binary_file_changed`)。 */
		binaryVersion?: { uri: string; version: number };
		/** 追補f 契約3: ビューアが表示できたときの記録(フォーカス中の pane)。 */
		onDisplayedFor?: (uri: string) => (() => void) | undefined;
		imageSizeMode?: ImageSizeMode;
		imageSvgViewMode?: SvgViewMode;
		modelCamera?: CameraState | null;
		videoViewer?: { seekToSegmentStart: (segment: ProvenanceSegment) => void } | null;
		/** 要件#40: 動画の素材パネルの受け口(フォーカス中の pane)。 */
		video?: {
			provenanceOpen: boolean;
			onToggleProvenance?: () => void;
			onPositionChange?: (sec: number) => void;
			onDurationChange?: (sec: number | null) => void;
		};
		/** 要件#40: 素材パネルそのもの(動画の下の帯。フォーカス中の pane)。 */
		provenancePanel?: Snippet;
		/** 要件#80 契約 8: 閲覧面の押下・右クリック(ページの自前メニュー)。 */
		onViewerPointerDown?: () => void;
		onViewerPointerUp?: () => void;
		onViewerContextMenu?: (event: MouseEvent) => void;
	} = $props();

	const uri = $derived(tab.content.kind === 'document' ? tab.content.uri : null);

	// --- 描く文書 -------------------------------------------------------------------------

	/** このタブの文書(フォーカス中なら窓の今の文書・そうでなければ store の覚え)。 */
	const stored = $derived.by((): DocumentPayload | undefined => {
		if (uri === null) return undefined;
		const current = windowState.currentDocument;
		if (focused && current?.uri === uri) return current;
		return workspace.documentOf(uri);
	});

	/** フォーカス中でない pane で、未保存の下書きがあればその文字列を描く。 */
	const doc = $derived.by((): DocumentPayload | undefined => {
		if (!stored || focused) return stored;
		const draft = windowState.drafts[stored.uri];
		return draft ? { ...stored, content: draft.text } : stored;
	});

	// 覚えていない文書(reload の復元の直後など)は、フォーカス中でない pane が自分で開いて覚える。フォーカス中の pane は
	// store(#showActive)が開く。
	$effect(() => {
		if (focused || uri === null) return;
		if (workspace.documentOf(uri)) return;
		const target = uri;
		let cancelled = false;
		openForDisplay(target)
			.then((opened) => {
				if (cancelled) return;
				workspace.rememberDocument(opened);
				workspace.retainDocuments();
			})
			.catch((err) => {
				if (!cancelled) alert(openFileFailedMessage(err));
			});
		return () => {
			cancelled = true;
		};
	});

	/**
	 * フォーカス中でない間に文書が差し替わった(外の変更)ら、面を作り直して新しい中身を描く(面は開いたときの中身しか読まない)。
	 * 下書きがある間は作り直さない(フォーカスが戻ると面が下書きを取り込む)。要件92 第3段b: その文書の編集面が窓にあるときも
	 * 作り直さない(外の変更は文書=面が取り込む。作り直すと未保存の編集・履歴・選択を失う)。
	 */
	let paneKey = $state(0);
	let shownDoc: DocumentPayload | undefined;
	$effect.pre(() => {
		const next = stored;
		const isFocused = focused;
		if (
			shownDoc &&
			next &&
			next !== shownDoc &&
			next.uri === shownDoc.uri &&
			!isFocused &&
			!windowState.drafts[next.uri] &&
			!untrack(() => sharedDocuments.has(next.uri))
		) {
			paneKey += 1;
		}
		shownDoc = next;
	});

	// --- 描画の結果 -------------------------------------------------------------------------

	const fileType = $derived(uri === null ? null : detectFileType(uri));
	const paneZoom = $derived.by(() => {
		if (focused) return zoom;
		if (fileType === null || !isZoomTarget(fileType)) return DEFAULT_ZOOM;
		return viewOf(workspace.views, tab.id).zoom;
	});

	/** 描画の作り直しが要る値(HTML は倍率・Markdown とコードは配色)。 */
	const renderKey = $derived(
		fileType === null
			? ''
			: `${fileType === 'html' ? paneZoom : ''}|${fileType === 'markdown' || fileType === 'text' ? codeTheme : ''}`
	);

	/** この pane の描画の結果(フォーカス中でない間は自分で描き、フォーカス中は窓の描画を写しておく)。 */
	let local = $state.raw<{ doc: DocumentPayload; key: string; result: DisplayResult } | null>(null);

	$effect(() => {
		const d = doc;
		const key = renderKey;
		if (focused || !d) return;
		const current = untrack(() => local);
		if (current && current.doc === d && current.key === key) return;
		const type = detectFileType(d.uri);
		const htmlZoom = type === 'html' ? untrack(() => paneZoom) : undefined;
		const code = type === 'markdown' || type === 'text' ? untrack(() => codeTheme) : undefined;
		let cancelled = false;
		renderForDisplay(d.uri, d.content, htmlZoom, code, htmlLinks)
			.then((result) => {
				if (!cancelled) local = { doc: d, key, result };
			})
			.catch((err) => console.warn('[tab-content] could not render the document:', err));
		return () => {
			cancelled = true;
		};
	});

	// フォーカス中は窓の描画を写しておく(フォーカスが外れた直後も同じ中身を描き続け、描き直さない)。
	$effect(() => {
		const d = doc;
		if (!focused || !d || windowState.renderedUri !== d.uri) return;
		const result: DisplayResult = {
			html: windowState.renderedHtml,
			index: windowState.sourceIndex,
			srcdoc: windowState.renderedSrcdoc ?? undefined,
			imageSrc: windowState.renderedImageSrc ?? undefined,
			modelSrc: windowState.renderedModelSrc ?? undefined,
			videoSrc: windowState.renderedVideoSrc ?? undefined,
			audioSrc: windowState.renderedAudioSrc ?? undefined,
			pdfSrc: windowState.renderedPdfSrc ?? undefined
		};
		const key = renderKey;
		untrack(() => {
			local = { doc: d, key, result };
		});
	});

	interface View {
		html: string;
		index: DisplayResult['index'];
		srcdoc: string | null;
		imageSrc: string | null;
		modelSrc: string | null;
		videoSrc: string | null;
		audioSrc: string | null;
		pdfSrc: string | null;
	}

	const EMPTY_VIEW: View = { html: '', index: null, srcdoc: null, imageSrc: null, modelSrc: null, videoSrc: null, audioSrc: null, pdfSrc: null };

	const view = $derived.by((): View => {
		if (!doc) return EMPTY_VIEW;
		if (focused && windowState.renderedUri === doc.uri) {
			return {
				html: windowState.renderedHtml,
				index: windowState.sourceIndex,
				srcdoc: windowState.renderedSrcdoc,
				imageSrc: windowState.renderedImageSrc,
				modelSrc: windowState.renderedModelSrc,
				videoSrc: windowState.renderedVideoSrc,
				audioSrc: windowState.renderedAudioSrc,
				pdfSrc: windowState.renderedPdfSrc
			};
		}
		// フォーカスが移った直後(窓の描画がまだ)は、この pane が描いておいた結果をそのまま使う。
		if (local && local.doc.uri === doc.uri) {
			const r = local.result;
			return {
				html: r.html,
				index: r.index,
				srcdoc: r.srcdoc ?? null,
				imageSrc: r.imageSrc ?? null,
				modelSrc: r.modelSrc ?? null,
				videoSrc: r.videoSrc ?? null,
				audioSrc: r.audioSrc ?? null,
				pdfSrc: r.pdfSrc ?? null
			};
		}
		return EMPTY_VIEW;
	});

	// --- HTML の検索の面(要件#54・要件92 第3段a 判断 23=pane ごと) ----------------------------------------------
	// HTML の閲覧(sandbox の iframe)には探せる文字が無いので、Command + F で複製面(Viewer)へ切り替えて探す。切り替えの
	// 持ち主はこの pane: フォーカスが外れても面は残り(語と面はこの pane のもの)、検索バーを閉じるか文書が替わると iframe へ戻る。

	/** この pane が HTML を複製面で出しているか。 */
	let htmlFind = $state(false);
	/** この pane が複製面へ切り替えたときの ⌘F(切り替えで生まれる Viewer へ渡す。ページの `findRequest` に足す)。 */
	let paneFindRequest = $state(0);

	onMount(() => {
		let off: (() => void) | null = null;
		let disposed = false;
		// Command + F。フォーカス中の pane だけが受ける(契約15 の 1)。複製面がもう出ていれば Viewer が自分で受ける。
		void listen(MENU_FIND_EVENT, () => {
			if (!focused || htmlFind || fileType !== 'html' || !doc) return;
			htmlFind = true;
			paneFindRequest += 1;
		})
			.then((unlisten) => {
				if (disposed) unlisten();
				else off = unlisten;
			})
			.catch(() => {});
		return () => {
			disposed = true;
			off?.();
		};
	});

	// ページの頼み(htmlFindOpen)。フォーカスを得た瞬間のページの値は前の pane のものなので、頼みとして数えない。
	let seenHtmlFindOpen = false;
	let paneWasFocused: boolean | null = null;
	$effect.pre(() => {
		const isFocused = focused;
		const asked = htmlFindOpen;
		untrack(() => {
			const first = paneWasFocused === null;
			const gained = !first && isFocused && !paneWasFocused;
			paneWasFocused = isFocused;
			if (!isFocused || gained) {
				seenHtmlFindOpen = asked;
				return;
			}
			if (asked && (first || !seenHtmlFindOpen) && fileType === 'html') htmlFind = true;
			seenHtmlFindOpen = asked;
		});
	});

	// 文書が替わったら閲覧の iframe へ戻す(ページの頼みがあれば上の effect がまた切り替える)。
	let htmlFindUri = untrack(() => uri);
	$effect.pre(() => {
		const current = uri;
		if (current === htmlFindUri) return;
		htmlFindUri = current;
		untrack(() => {
			if (!(focused && htmlFindOpen && fileType === 'html')) htmlFind = false;
		});
	});

	/** Viewer の検索バーの開閉。閉じたら iframe へ戻す。ページへはフォーカス中の pane だけが知らせる。 */
	function handlePaneFindOpenChange(open: boolean) {
		if (!open) htmlFind = false;
		if (focused) onFindOpenChange?.(open);
	}

	const versionOf = (target: string) => (binaryVersion.uri === target ? binaryVersion.version : 0);
	const displayed = (target: string) => (focused ? onDisplayedFor?.(target) : undefined);

	/**
	 * 要件92 契約13 の 1: Viewer を通らないビューアの上の「file was removed」の帯(Viewer は自分の帯を持つ)。フォーカス中の pane は
	 * 窓の印、フォーカス中でない pane は自分の文書の store の印(照合 P3-2)。窓の印を見るのは窓の今の文書がこの pane の文書のときだけ
	 * (フォーカスの移り変わりの途中は store の印=帯を作り直さない・再照合 P2-1。Viewer と同じ規則)。
	 */
	const removedBanner = $derived(
		(focused && windowState.currentDocument?.uri === uri
			? windowState.externalRemoved
			: uri !== null && workspace.isRemoved(uri)) &&
			doc !== undefined &&
			((view.srcdoc !== null && !htmlFind) ||
				view.imageSrc !== null ||
				view.modelSrc !== null ||
				view.videoSrc !== null ||
				view.audioSrc !== null ||
				view.pdfSrc !== null)
	);

	// --- 窓の状態と結ぶ表示(フォーカス中の pane だけ) ----------------------------------------------

	let paneSizeMode = $state<ImageSizeMode>(DEFAULT_SIZE_MODE);
	let paneSvgViewMode = $state<SvgViewMode>(DEFAULT_SVG_VIEW_MODE);
	let paneCamera = $state.raw<CameraState | null>(null);
	let paneVideo = $state<{ seekToSegmentStart: (segment: ProvenanceSegment) => void } | null>(null);

	// 描くのはいつもこの pane の値。フォーカス中にページが値を変えたら(メニュー・タブへ戻ったときの当て直し)写す。フォーカスが
	// 移った瞬間のページの値は前の pane のものなので写さない(ページの当て直しがこの pane の控えを入れ直す)。
	$effect.pre(() => {
		const value = imageSizeMode;
		if (untrack(() => focused)) paneSizeMode = value;
	});
	$effect.pre(() => {
		const value = imageSvgViewMode;
		if (untrack(() => focused)) paneSvgViewMode = value;
	});
	$effect.pre(() => {
		const value = modelCamera;
		if (untrack(() => focused)) paneCamera = value;
	});

	$effect(() => {
		if (focused) videoViewer = paneVideo;
	});

	// --- フォーカス中でない pane のスクロール位置(作り直されたとき) ----------------------------------

	let rootEl = $state<HTMLDivElement | undefined>(undefined);

	// 要件92 第3段b 契約14 の 2: 表でなくなったら、再生中の動画・音声を一時停止する(表に戻っても再生しない=人が押すまで)。
	$effect(() => {
		if (shown || !rootEl) return;
		for (const media of rootEl.querySelectorAll<HTMLMediaElement>('video, audio')) {
			if (!media.paused) media.pause();
		}
	});

	let scrollRestored = false;
	$effect(() => {
		void view.html;
		// 要件92 第3段b 照合 P2-1: 表でない間(display: none=layout が無い)は待ち、表になったら当てる
		if (scrollRestored || focused || !doc || !shown) return;
		const top = viewOf(workspace.views, tab.id).scrollTop;
		if (top <= 0) {
			scrollRestored = true;
			return;
		}
		void tick().then(() => {
			const scroller = rootEl?.querySelector<HTMLElement>('article.viewer');
			if (!scroller || scroller.scrollHeight <= scroller.clientHeight) return;
			scroller.scrollTop = top;
			scrollRestored = true;
		});
	});
</script>

<!--
	要件#80 契約 8: 閲覧面の右クリック(文書があれば Reload File の自前メニュー)。マウスの近道でしかなく、キーボードでは
	View ▸ Reload File(Command + R)が同じものを呼ぶ。
-->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="viewer-main"
	class:with-banner={removedBanner}
	data-tab-id={tab.id}
	bind:this={rootEl}
	onpointerdowncapture={() => onViewerPointerDown?.()}
	onpointerupcapture={() => onViewerPointerUp?.()}
	oncontextmenu={(event) => onViewerContextMenu?.(event)}
>
	{#if doc}
		<!--
			要件92 契約13 の 1: 開いているファイルが外で消えてもタブは閉じず、帯で知らせる。Viewer を通らないビューア
			(HTML の表示・画像・3D・動画・音声・PDF)の上に置く(Viewer は自分の帯を持つ)。Close はそのタブを閉じる。
		-->
		{#if removedBanner}
			<RemovedBanner dirty={focused ? windowState.dirty : uri !== null && windowState.isDirty(uri)} onClose={() => void workspace.close([tab.id])} />
		{/if}
		{#key paneKey}
			<!--
				srcdoc がある=HTML ファイル(要件#8)。生の content は {@html} 経路に載せない。
				要件#74 契約21: HTML は要件79 が入るまで読むだけ(検索の間だけ Viewer の複製面)。
			-->
			{#if view.srcdoc !== null && !htmlFind}
				<HtmlViewer srcdoc={view.srcdoc} />
				<!-- imageSrc がある=画像ファイル(要件#16)。srcdoc と同じ形の分岐 -->
			{:else if view.imageSrc !== null}
				<ImageViewer
					uri={doc.uri}
					src={imageSrcWithVersion(view.imageSrc, versionOf(doc.uri))}
					source={doc.content}
					onDisplayed={displayed(doc.uri)}
					bind:sizeMode={
						() => paneSizeMode,
						(value) => {
							paneSizeMode = value;
							if (focused) imageSizeMode = value;
						}
					}
					bind:svgViewMode={
						() => paneSvgViewMode,
						(value) => {
							paneSvgViewMode = value;
							if (focused) imageSvgViewMode = value;
						}
					}
				/>
				<!-- modelSrc がある=3D モデル(要件#23)。版数も同じ `binary_file_changed` の機構に乗る -->
			{:else if view.modelSrc !== null}
				<!--
					three.js は重い(数百 KB)ので、3D モデルを開いたときだけ読み込む
					(mermaid を図が出たときだけ `import()` するのと同じ整理)。
				-->
				{#await import('../ModelViewer.svelte') then module}
					<module.default
						uri={doc.uri}
						src={imageSrcWithVersion(view.modelSrc, versionOf(doc.uri))}
						onDisplayed={displayed(doc.uri)}
						active={shown}
						bind:cameraState={
							() => paneCamera,
							(value) => {
								paneCamera = value;
								if (focused) modelCamera = value;
							}
						}
					/>
				{/await}
				<!-- videoSrc がある=動画(要件#28)。プレースホルダになる mkv/avi・ssh もこの経路(出し分けは VideoViewer の中) -->
			{:else if view.videoSrc !== null}
				<!--
					要件#40 追補1(Q31): 素材パネルは動画ペインの**下**に敷く横帯。内側の `.video-main` は VideoViewer を
					今までどおり「行方向 flex の子」のまま置くための一枚。
				-->
				<div class="video-stack">
					<div class="video-main">
						<VideoViewer
							bind:this={paneVideo}
							uri={doc.uri}
							src={imageSrcWithVersion(view.videoSrc, versionOf(doc.uri))}
							provenanceOpen={focused && video.provenanceOpen}
							onToggleProvenance={focused ? video.onToggleProvenance : undefined}
							onPositionChange={focused ? video.onPositionChange : undefined}
							onDurationChange={focused ? video.onDurationChange : undefined}
							onDisplayed={displayed(doc.uri)}
						/>
					</div>
					{#if focused}
						{@render provenancePanel?.()}
					{/if}
				</div>
				<!-- audioSrc がある=音声(要件#50)。プレースホルダになる ssh もこの経路(出し分けは AudioViewer の中) -->
			{:else if view.audioSrc !== null}
				<AudioViewer
					uri={doc.uri}
					src={imageSrcWithVersion(view.audioSrc, versionOf(doc.uri))}
					onDisplayed={displayed(doc.uri)}
				/>
				<!-- pdfSrc がある=PDF(要件#29)。プレースホルダになる ssh もこの経路(出し分けは PdfViewer の中) -->
			{:else if view.pdfSrc !== null}
				<PdfViewer
					uri={doc.uri}
					src={imageSrcWithVersion(view.pdfSrc, versionOf(doc.uri))}
					onDisplayed={displayed(doc.uri)}
					active={shown}
				/>
			{:else}
				<Viewer
					document={doc}
					{focused}
					tabId={tab.id}
					html={view.html}
					index={view.index}
					{onRequestAddMark}
					{onToggleMarks}
					{marksOpen}
					zoom={paneZoom}
					findRequest={findRequest + paneFindRequest}
					{findInitialQuery}
					{findInitialIndex}
					onFindOpenChange={handlePaneFindOpenChange}
					{aiTools}
					{codeTheme}
				/>
			{/if}
		{/key}
	{:else}
		<EmptyState />
	{/if}
</div>

<style>
	/*
	 * ビューア側。行方向のままなので各ビューアの `flex: 1` / `min-width: 0` は
	 * これまでどおり効き、高さはバーを引いた残りに収まる(min-height: 0 = 縮める許可)。
	 */
	.viewer-main {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
	}

	/*
	 * 要件92 契約13 の 1: Viewer を通らないビューアの上に「file was removed」の帯を出している間だけ、縦に積む
	 * (帯は 1 行・ビューアは残りの高さ)。
	 */
	.viewer-main.with-banner {
		flex-direction: column;
	}

	.viewer-main.with-banner > :global(*) {
		flex: 1;
		min-height: 0;
		min-width: 0;
	}

	.viewer-main.with-banner > :global(.external-change) {
		flex: none;
	}

	/*
	 * 動画ビューアと素材パネルの縦積み(要件#40 追補1)。行の中では今までの
	 * VideoViewer と同じ場所を占め(`flex: 1`)、その中を上下に割る。
	 */
	.video-stack {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.video-main {
		flex: 1;
		min-height: 0;
		display: flex;
	}
</style>
