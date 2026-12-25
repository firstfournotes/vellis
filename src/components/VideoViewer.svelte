<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import Icon from './Icon.svelte';
	import { observeAppearance } from '$lib/theme';
	import { mediaControlsCompact } from '$lib/media-controls';
	import { mediaShortcutGroups } from '$lib/media-shortcuts';
	import {
		DEFAULT_PLAYBACK_SPEED,
		PLAYBACK_SPEEDS,
		PLAYBACK_SPEED_TITLE,
		applyPlaybackSpeed,
		closeOnPointerDownOutside,
		focusCheckedSpeedItem,
		formatPlaybackSpeed,
		handleSpeedMenuKeyDown,
		playbackSpeedKeyAction,
		stepPlaybackSpeed,
	} from '$lib/playback-speed';
	import { openPath } from '@tauri-apps/plugin-opener';
	import { planOpenVideoExternally, videoViewMode } from '$lib/video-viewing';
	import { isRemoteMedia } from '$lib/remote-media.svelte';
	import { createRemotePlayback } from '$lib/remote-playback.svelte';
	import {
		LARGE_FRAME_STEP,
		barCapabilities,
		describePosition,
		formatMilliTime,
		frameKeyAction,
		frameNumberForMediaTime,
		initialSeekTime,
		loadFrameIndex,
		nearestFrame,
		seekTimeForFrame,
		stepFrame,
		type FrameIndex,
	} from '$lib/video-frame';
	import { segmentStartSeconds, type ProvenanceSegment } from '$lib/video-provenance';
	import {
		WAVEFORM_BUCKETS,
		analyzeWaveform,
		decodeWaveformAudio,
		extractWaveformAudio,
		laneBoxes,
		peakRects,
		waveformBandNote,
		type WaveformPeaks,
		type WaveformResult,
	} from '$lib/audio-waveform';
	import {
		DEFAULT_WAVEFORM_HEIGHT,
		clampWaveformHeight,
		dragWaveformHeight,
		loadWaveformHeight,
		saveWaveformHeight,
	} from '$lib/waveform-resize';
	import {
		SEEK_THUMB_INSET_PX,
		followWaveformWindow,
		normalizeWheelDelta,
		scrollWaveformWindow,
		seekThumbWindowIndicator,
		waveformLaneDrawWidth,
		waveformMinWindowSeconds,
		waveformWindowSeconds,
		waveformZoomHeadX,
		waveformZoomSeekTime,
		wheelZoomFactor,
		windowPeaks,
		windowPeaksFromCoarse,
		windowXToTime,
		zoomWaveformAtAnchor,
	} from '$lib/waveform-zoom';
	import {
		DEFAULT_SPECTRUM_HEIGHT,
		SPECTRUM_TICK_ROW_PX,
		analyzeSpectrumSource,
		clampSpectrumHeight,
		createExtractionShare,
		createPeakHold,
		decodeSpectrumAudio,
		dragSpectrumHeight,
		drawSpectrum,
		loadSpectrumHeight,
		resetPeakHold,
		saveSpectrumHeight,
		spectrumBandNote,
		spectrumDbTickMarks,
		spectrumFrequencyTickMarks,
		spectrumLaneCount,
		spectrumLaneLabelMarks,
		spectrumLanes,
		updatePeakHold,
		type PeakHold,
		type SpectrumSource,
	} from '$lib/audio-spectrum';
	import {
		currentSpectrumShown,
		setSpectrumAvailable,
		subscribeSpectrumShown,
	} from '$lib/spectrum-visibility';

	let {
		uri,
		src,
		provenanceOpen = false,
		onToggleProvenance,
		onPositionChange,
		onDurationChange,
		onDisplayed,
		active = true,
	}: {
		/** 表示中のファイルの絶対 URI(file: / ssh:)。再生可否の判定と表示名に使う。 */
		uri: string;
		/**
		 * `<video>` に載せる `vellis-asset:` URI(`renderForDisplay` が組み立て、
		 * 変更のたび版数が付く=要件#22 の機構)。プレースホルダのときは使わない。
		 */
		src: string;
		/** 素材パネル(要件#40)が開いているか。ツールバーのトグルの見た目に出る。 */
		provenanceOpen?: boolean;
		onToggleProvenance?: () => void;
		/**
		 * 再生位置(秒)の持ち上げ(要件#40 契約⑪)。**渡されたときだけ呼ぶ** ――
		 * パネルが閉じているのに毎フレーム親を起こす理由がない。
		 */
		onPositionChange?: (sec: number) => void;
		/** 実尺(秒)の持ち上げ。null =まだ判らない(鮮度の尺判定を止める=契約⑩)。 */
		onDurationChange?: (sec: number | null) => void;
		/**
		 * 動画を表示できた(`<video>` の `loadedmetadata`)ときと、mkv/avi のプレースホルダを
		 * 出したときに呼ぶ(要件#64 追補f 契約3・改訂 f-2)。再生の失敗(エラーの表示)では
		 * 呼ばない。1 回開くごとに 1 回へ絞るのはページの側。
		 */
		onDisplayed?: () => void;
		/** 要件92 契約14 の 2: このタブが表か。リモートの待ちの間に裏へ回ったら、読めても再生しない。 */
		active?: boolean;
	} = $props();

	/** 長押しの初動までの待ち(ms)。押しっぱなしの意図が固まる程度に置く。 */
	const REPEAT_DELAY_MS = 400;
	/** 連射の間隔(ms)。フレーム送りが目で追える速さ。 */
	const REPEAT_INTERVAL_MS = 80;
	/**
	 * シークが止まったとみなすまでの、visible の間の `seeking` の長さ(ms・要件#37 追補i 契約1)。
	 * 普通のシークは長くても 1 秒弱(追補g の fs で最大 0.92 秒)なので、その上に置く。
	 */
	const STALLED_SEEK_MS = 1500;

	/**
	 * 波形帯の高さ(px・要件#41 契約②/要件#42)。
	 *
	 * 山の形が読めて、かつバーと合わせても再生面を圧迫しない高さ。振幅は上下対称に
	 * 描くので、片側の実効は半分になる。既定は 84px(要件#42 = 旧 56px の 1.5 倍)で、
	 * 帯の上端をドラッグして変えられる。範囲と保存の判定は `$lib/waveform-resize` の
	 * 純関数が唯一の持ち場で、ここは「いつ呼ぶか」だけを持つ(要件#9 の幅と同じ整理)。
	 * 初期値は既定高 — onMount で保存値に差し替わる。
	 */
	let waveformHeight = $state(DEFAULT_WAVEFORM_HEIGHT);
	/** 帯の上端ハンドルを掴んでいるか。掴んでいる間だけ仕切りに色が付く。 */
	let resizingWaveform = $state(false);
	/**
	 * 横軸の器の左右の位置(px・要件#41 追補g 契約2)。器は帯の枠線の内側に置くので、
	 * つまみの中心までの距離から枠線(1px)のぶんを引く ―― 枠線の太さを変えるときは
	 * この 1 も変える。
	 */
	const WAVEFORM_AXIS_INSET_PX = SEEK_THUMB_INSET_PX - 1;

	// 再生の開始に失敗した(コーデック未対応・ファイル消滅・ssh 切断)。黒画面のまま
	// 何も起きないより、表示できないことを文字で返す(ImageViewer の要件#16 ⑧と同じ整理)。
	let loadFailed = $state(false);

	let fileName = $derived(uri.slice(uri.lastIndexOf('/') + 1));
	let mode = $derived(videoViewMode(uri));
	/** 「既定アプリで開く」を出せるか。ssh は null =出さない(要件#19 の前例)。 */
	let externalPlan = $derived(planOpenVideoExternally(uri));

	let video: HTMLVideoElement | undefined = $state();
	let pane: HTMLDivElement | undefined = $state();
	/**
	 * 中央寄せされる塊(要件#43 契約①)の実体。ドラッグ開始時の自由余白
	 * (pane の高さ − 塊の高さ)を測るためだけに持つ。
	 */
	let stage: HTMLDivElement | undefined = $state();
	let controls: HTMLDivElement | undefined = $state();

	/** フレーム索引。null =この動画からは取れなかった(縮退・要件#37 契約⑦)。 */
	let frameIndex = $state<FrameIndex | null>(null);
	/** 索引を取り直した回数(Try Again。要件133)。 */
	let frameIndexTries = $state(0);
	let playing = $state(false);
	let audioMuted = $state(false);
	/**
	 * 再生速度(要件100)。消音と同じく素材ではなく利用者の設定なので、読み込み直し(同じファイルの
	 * 開き直し・`{#key}` の作り直し)でも保つ。別のファイル(`uri` が変わる)では x1 に戻す(契約5)。
	 * 部品が持つだけで、どこにも保存しない。
	 */
	let playbackSpeed = $state(DEFAULT_PLAYBACK_SPEED);
	let speedMenuOpen = $state(false);
	let speedControl: HTMLDivElement | undefined = $state();
	let speedButton: HTMLButtonElement | undefined = $state();
	let speedMenu: HTMLDivElement | undefined = $state();
	/** 表示の基準になる再生位置(秒)。rVFC の mediaTime が入る(契約③)。 */
	let position = $state(0);
	/** `<video>` が知っている総尺(秒)。0 =まだ判らない。 */
	let mediaDuration = $state(0);
	/**
	 * `mediaDuration` がどの `src` の尺か(要件#37 追補a)。読み込み直しの effect が
	 * 同じ src の開き直しで尺を捨てないための控え。表示ではないので `$state` にしない。
	 */
	let durationSrc: string | null = null;
	/** シークバーを掴んでいる間の位置(秒)。null =掴んでいない。 */
	let scrubbing = $state<number | null>(null);

	/**
	 * 直前のコマ送りで狙ったフレーム。
	 *
	 * 連射(長押し)は 80ms 間隔で歩数を積むが、シークの結果が rVFC で返るのはその後。
	 * 実位置を基準にすると届いていない歩数が消えて足踏みするので、送った先を控えて
	 * そこから次を数える。実位置が追いついたら捨てる。
	 */
	let requestedFrame: number | null = null;
	let repeatTimer: ReturnType<typeof setTimeout> | null = null;

	/**
	 * 初期シーク(要件#39)をまだ当ててよいか。
	 *
	 * ユーザーが位置に触れた時点(再生・シーク・コマ送り)で降ろし、以降は割り込まない
	 * (契約⑤)。読み込み直しのたびに立て直す。
	 */
	let initialSeekPending = true;

	/**
	 * `<video>` の世代(要件#37 追補i 契約2)。止まったシークを見張りが見つけたら 1 つ進め、
	 * 同じ `src` のまま要素だけを作り直す ―― `src` の文字列を変えると、索引・波形の取り直しと
	 * 開き直しの effect(追補a・b・e)まで走ってしまう。
	 */
	let videoGeneration = $state(0);
	/**
	 * 作り直した要素の `loadedmetadata` で当てる行き先(秒・契約2)。null =作り直しではない
	 * (初期シークの経路)。当てたら空にする。
	 */
	let stalledSeekTarget: number | null = null;
	/**
	 * 行き先を当てた要素と行き先(契約4)。その要素の次の `seeking` が同じ行き先なら作り直しの
	 * 戻しなので、利用者の新しいシークに数えない。次の `seeking` で使い切る(行き先が違えば、
	 * 戻しの `seeking` が来ないうちに利用者がシークした=新しいシーク)。
	 */
	let stalledSeekRestoring: { el: HTMLVideoElement; target: number } | null = null;
	/**
	 * いまのシークで作り直しを使ったか(契約4=1 つの行き先につき 1 回)。作り直しの戻し以外の
	 * シークが来たら降ろす(=新しいシークは 1 から数える)。表示ではないので `$state` にしない。
	 */
	let stalledSeekRebuilt = false;

	// --- リモート(ssh)の読み取り(要件133 契約5・11・12)。手元の動画では使わない ---
	const playback = createRemotePlayback({
		uri: () => uri,
		src: () => src,
		inline: () => mode === 'inline',
		active: () => active,
		element: () => video,
		rebuild: (at) => {
			if (at === null) videoGeneration += 1;
			else rebuildStalledVideo(at);
		},
		// 1ms は、コマの時刻の丸めのずれ。
		nextFrameTime: (time) =>
			frameIndex ? (frameIndex.times[frameNumberForMediaTime(frameIndex, time + 0.001) + 1] ?? Infinity) : null,
	});

	const { player, analysis } = playback;
	let remote = $derived(playback.remote);

	function loadWaveform(event: MouseEvent): void {
		// 帯のクリックはシーク。
		event.stopPropagation();
		// ボタンは消えるので、キー操作の受け口をペインに戻す。
		pane?.focus();
		analysis.confirm();
	}

	function tryAgain(): void {
		loadFailed = false;
		// 外れた要素の `pause` は届かない。止まった状態から、失敗した位置の絵を出す。
		playing = false;
		scrubbing = null;
		requestedFrame = null;
		stalledSeekRebuilt = false;
		stalledSeekTarget = position > 0 && !initialSeekPending ? position : null;
		if (stalledSeekTarget === null) initialSeekPending = true;
		if (frameIndex === null) frameIndexTries += 1;
		// 読めなかった波形も、再生と一緒にやり直す。
		if (waveform?.state === 'unreadable') {
			waveform = null;
			analyzedSrc = null;
		}
		if (spectrumSource?.state === 'unreadable') {
			spectrumSource = null;
			spectrumAnalyzedSrc = null;
		}
		playback.retry();
	}

	/** 再生できなかった(要素の `error`)か、読めなかった。 */
	let failed = $derived(loadFailed || player.failure !== null);
	/** 再生のボタンが表すもの。待っている間は、読めたら再生するか。 */
	let playIntended = $derived(player.held ? player.resumes : playing);

	/** 解析結果。null =まだ解析していない(src が変わった直後・解析中)。 */
	let waveform = $state<WaveformResult | null>(null);
	let waveformAnalyzing = $state(false);
	/**
	 * どの `src` の波形を持っているか(要件#44 契約③のキャッシュ)。
	 *
	 * 版数付きの `src` が鍵なので、同じ動画を見ている間の解析は1回きり・ディスク上の
	 * ファイルが差し替われば作り直しになる。`$state` にしないのは、これが表示ではなく
	 * 「済んだかどうか」の控えだから(解析の起動条件に自分が入ると回り続ける)。
	 */
	let analyzedSrc: string | null = null;
	let waveformCanvas: HTMLCanvasElement | undefined = $state();
	/**
	 * 横軸の器の実幅(px・要件#41 追補g 契約3)。帯はシークバーと同じ幅で、器はその両端を
	 * つまみの可動域ぶん内側へ寄せたもの ―― これが横軸の長さになる。
	 */
	let waveformWidth = $state(0);
	/**
	 * シークバーの器の実幅(px・要件#47 契約③)。窓指標の left/width をここへ写す。
	 * 帯の幅とは別に測る ―― 見た目は同じ幅でも、指標はバー側の座標に乗るものだから。
	 */
	let seekWidth = $state(0);
	/**
	 * ボタンの列の実幅(px・要件101 契約4)。境より狭いと列に `compact` を付け、ボタンの下の文字を
	 * 見えなくしてアイコンだけにする(名前は変わらない・2 段に折り返さない)。0 =まだ測れていない。
	 */
	let buttonsWidth = $state(0);
	let controlsCompact = $derived(mediaControlsCompact(buttonsWidth));
	/**
	 * 波形の時間軸の倍率(要件#47 契約①②)。1 =全尺が帯幅に収まる状態。
	 *
	 * `windowStart` と対で「いま帯が映している窓」を表す。**`localStorage` には保存
	 * しない** ―― 帯の高さ(要件#42)と違い、窓は特定のファイルの中の位置であって
	 * 好みの設定ではない。`src` が変われば等倍・先頭へ戻る(契約①)。
	 */
	let waveformZoom = $state(1);
	/** 窓の開始時刻(秒)。倍率 1 のときは常に 0。 */
	let waveformWindowStart = $state(0);
	/**
	 * ドラッグ開始時のキャプチャ(要件#43 契約④)。以後の高さは
	 * この3値と移動量だけから `dragWaveformHeight` が決める ―― 中央寄せの下では
	 * 帯の下端が動く(伸びた分の半分だけ下がる)ので、下端やその時々の高さを
	 * 基準にすると指と上端の対応が崩れる。
	 */
	let dragStart: { height: number; y: number; freeSpace: number } | null = null;

	// --- The audio spectrum band (requirement #91) ----------------------------------------------
	/** View ▸ Show Audio Spectrum (app-wide, contract 11). Hidden = no divider, no band, no analysis. */
	let spectrumShown = $state(currentSpectrumShown());
	/** The 32 kHz audio of this `src`. null = not analysed yet (just opened, analysing, or hidden). */
	let spectrumSource = $state<SpectrumSource | null>(null);
	let spectrumAnalyzing = $state(false);
	/** Which `src` the spectrum's audio belongs to (the waveform's `analyzedSrc`, kept apart). Not drawn, so not `$state`. */
	let spectrumAnalyzedSrc: string | null = null;
	let spectrumCanvas: HTMLCanvasElement | undefined = $state();
	/** The band's inner width = the 20 Hz…16 kHz axis (the canvas spans it without an inset). */
	let spectrumWidth = $state(0);
	/** The band height (contract 2): its own key, the waveform's rules. Replaced by the saved value on mount. */
	let spectrumHeight = $state(DEFAULT_SPECTRUM_HEIGHT);
	let resizingSpectrum = $state(false);
	let spectrumDragStart: { height: number; y: number; freeSpace: number } | null = null;
	/** One peak-hold line per lane (contract 6). Reset by a seek; not drawn state. */
	let peakHolds: PeakHold[] = [];
	/** The movie's audio is read once per `src` for the waveform and the spectrum together (contract 9). */
	const extractionShare = createExtractionShare((target) =>
		isRemoteMedia(target) ? analysis.audioBytes(target) : extractWaveformAudio(target),
	);
	let spectrumNote = $derived(spectrumBandNote(spectrumSource, spectrumAnalyzing));
	/** 読むか聞くボタンの文(要件133 契約14)。どちらの帯のボタンでも両方を作る。null= 出さない。 */
	let spectrumLoadLabel = $derived(spectrumSource === null ? analysis.label : null);
	/** The canvas height: the band minus the row of frequency labels under it. */
	let spectrumCanvasHeight = $derived(Math.max(0, spectrumHeight - SPECTRUM_TICK_ROW_PX));
	let spectrumLaneTotal = $derived(spectrumLaneCount(spectrumSource));
	/** The lanes at the playback position (contract 7): recomputed whenever the position moves. */
	let spectrumDbLanes = $derived(
		spectrumShown && spectrumSource?.state === 'ready' ? spectrumLanes(spectrumSource, position) : null,
	);
	let spectrumLaneLabels = $derived(spectrumLaneLabelMarks(spectrumLaneTotal, spectrumCanvasHeight));
	let spectrumDbTicks = $derived(spectrumDbTickMarks(spectrumLaneTotal, spectrumCanvasHeight));
	const spectrumFrequencyTicks = spectrumFrequencyTickMarks();

	let capabilities = $derived(barCapabilities(frameIndex));
	/** ショートカットの一覧(要件105 契約4)。フレームの情報が無い動画では Frame Step の組が無い。 */
	let shortcutGroups = $derived(mediaShortcutGroups('video', { frameStepping: capabilities.frameStepping }));
	/** 掴んでいる間は指の位置を、離していれば再生位置を映す。 */
	let barPosition = $derived(scrubbing ?? position);
	/** シークバーの範囲。索引があればそちらが正で、無い動画は `<video>` の申告に従う。 */
	let barDuration = $derived(frameIndex?.duration ?? mediaDuration);
	/**
	 * いま帯が映している窓の実尺(秒・要件#47 契約②)。倍率 1 なら全尺そのもので、
	 * このとき横軸はシークバーと一致する(要件#41 契約②の改訂=「倍率 1 のとき一致」)。
	 */
	let waveformSeconds = $derived(waveformWindowSeconds(waveformZoom, barDuration));
	/**
	 * いま帯に描くレーンの包絡(`windowLanes`)。解析中と縮退のときは null =帯を消す。
	 * 依存は波形の結果・倍率・窓の始まり・窓の秒数だけ(要件#50 追補f)―― 描画の effect の
	 * 中で計算すると、帯の高さや幅が変わるたびに保持している標本を全部舐め直し、長い素材を
	 * 拡大して高さをドラッグするとカクつく。
	 */
	let waveformLanes = $derived(
		waveform?.state === 'ready'
			? windowLanes(waveform, waveformZoom, waveformWindowStart, waveformSeconds)
			: null,
	);
	/**
	 * この素材で許される窓の下限(秒・要件#47 契約②⑦)。生標本を捨てた素材
	 * (保持上限超過)では粗レベルの刻みが底になり、上限倍率がそのぶん下がる。
	 */
	let waveformMinWindow = $derived(
		waveformMinWindowSeconds(
			waveform?.state === 'ready' && !waveform.samples,
			waveform?.state === 'ready' ? (waveform.sampleRate ?? 0) : 0,
		),
	);
	/**
	 * 再生ヘッドの x、または `null` =窓の外(要件#47 契約⑥)。
	 *
	 * 窓の外を端へ clamp すると居ない場所にヘッドが立つので、そのときは描かない。
	 * 倍率 1 では窓 = 全尺なので、従来どおり `barDuration` の線形写像になる。
	 */
	let waveformHeadX = $derived(
		waveformZoomHeadX(barPosition, waveformWindowStart, waveformSeconds, waveformWidth),
	);
	/**
	 * シークバーへ重ねる窓指標(要件#47 契約③・案B)。シークバーは全尺のまま据え置き、
	 * 「全体のどこを見ているか」だけをこの枠が語る。倍率 1 では `null` =出さない。
	 * 枠はつまみの可動域に乗せる(要件#41 追補g 契約4)。
	 */
	let waveformIndicator = $derived(
		seekThumbWindowIndicator(waveformWindowStart, waveformSeconds, barDuration, seekWidth),
	);
	/**
	 * 帯に出す文言(解析中・縮退の理由)。null のときだけ波形そのものを出す。
	 *
	 * 判定は `waveformBandNote`(要件#45 契約③)に委ねる ―― 文言と出し分けは DOM の要らない
	 * 純関数側に置き、ここは状態を渡すだけにする。
	 */
	let waveformNote = $derived(waveformBandNote(waveform, waveformAnalyzing));
	let waveformLoadLabel = $derived(waveform === null ? analysis.label : null);
	/**
	 * ステレオのときだけ出す L/R ラベル(追補d)。縦位置はレーンの器と同じ値から取る。
	 * 1段(mono・縮退)と縮退表示のときは出さない ―― 段が1つならラベルは何も足さない。
	 */
	let waveformLaneLabels = $derived(
		waveform?.state === 'ready' && waveform.lanes.length === 2
			? laneBoxes(2, waveformHeight).map((box, index) => ({
					text: index === 0 ? 'L' : 'R',
					y: box.y,
				}))
			: [],
	);

	/**
	 * 3表記(契約①)。索引が無い動画でも時間だけは出す(契約⑦=フレーム系だけが落ちる)。
	 */
	let readout = $derived(
		frameIndex
			? describePosition(frameIndex, barPosition)
			: {
					frame: 0,
					frameText: '',
					timeText: formatMilliTime(barPosition),
					smpteText: null,
				},
	);

	// 読み込み直しが起きるたびに失敗状態と再生状態を落とす。ディスク上のファイルが
	// 直れば版数付きの新しい src が降ってくるので、もう一度再生を試みる。
	$effect(() => {
		const key = src;
		loadFailed = false;
		playing = false;
		position = 0;
		// 尺だけは「src が前回と同じなら残す」(要件#37 追補a・backlog 224)。同じファイルの
		// 開き直しでもこの effect は走るが、`{#key src}` は文字列で比べるので `<video>` は
		// 据え置き=`durationchange` はもう来ない。ここで 0 にすると索引の無い動画(webm)の
		// シークバーが尺 0 のまま死ぬ。据え置かれた `<video>` の duration を読み直す手も
		// あるが、src が変わった回では `bind:this` の差し替えより先にここが走りうるので、
		// 古い要素の尺を拾う恐れがある。文字列の一致は `{#key}` の判定そのものなので、
		// 「`<video>` が作り直されない ⇔ 尺を残す」がずれない。
		const reopened = key === durationSrc;
		if (!reopened) mediaDuration = 0;
		durationSrc = key;
		scrubbing = null;
		requestedFrame = null;
		initialSeekPending = true;
		// 止まったシークの作り直し(要件#37 追補i)の行き先は、読み込み直しより前のもの。
		// 持ち越すと、開き直しの先頭への巻き戻し(追補b)や別の素材の初期シークを上書きする。
		stalledSeekTarget = null;
		stalledSeekRestoring = null;
		stalledSeekRebuilt = false;
		stopRepeat();
		// 同じ src の開き直しでは、据え置かれた `<video>` も初めて開いたときの状態へ
		// そろえる(要件#37 追補b・backlog 238)。`loadedmetadata` はもう来ないので、
		// ここで止めてから先頭への初期シークを当て直す ―― 状態だけ初期化すると、表示は
		// 先頭なのに画面と再生は途中のまま(再生中なら音は続くのにボタンが Play)になる。
		// 止めるのは再生中のときだけで、`play()` は呼ばない(要件#39 契約②=自動再生しない)。
		// 初期シークも初めて開いたときと同じ二段構えにする: ここでは縮退値を当てて
		// `initialSeekPending` を立てたままにし、精密値は索引の取り直し(下の effect が
		// 開き直しでも索引を捨てて取り直す)が届いた時点の寄せ直しに任せる。手元の古い
		// 索引で精密値を当てて役目を終えると、取り直しの間はシークバーの範囲が一瞬 0 に
		// なり、そこで丸められた値が索引の到着後も戻らない。取り直しの間に触られたら
		// 寄せ直しは割り込まない(契約⑤は不変)。`src` が変わった回は `<video>` が
		// 作り直されて `loadedmetadata` からやり直すので触らない(この時点の `video` は
		// まだ古い要素でありうる)。`video` は追跡しない ―― 追跡すると要素の差し替えの
		// たびにこの effect が走り、再生状態や波形の控えまで捨ててしまう。
		if (reopened) {
			untrack(() => player.forgetPlay());
			const el = untrack(() => video);
			if (el) {
				if (!el.paused) el.pause();
				el.currentTime = initialSeekTime(null);
			}
		}
		// 別ファイル(または版数の変わった同じファイル)の波形は別物。控えごと捨てる
		// (要件#44 契約③)。捨てた直後に次の effect が解析し直す。
		// 同じ src の開き直しでは捨てない(要件#44 追補a・backlog 239)。素材は同じなので
		// 解析済みの波形はそのまま使え、捨てると同じ素材を解析し直して帯に「解析中」が
		// 一瞬出る。解析が終わる前に開き直した場合は、解析の effect が同じ src で走り直す
		// ときの cleanup が控えを戻すので、そちらで従来どおりやり直しになる。
		// ただし控えの結果が「読めなかった」(`unreadable`)なら、開き直しでも捨てて解析し
		// 直す(要件#44 追補b・Issue #620)。読み込みや IPC の一時的な失敗でありうるので、
		// 素材が同じでも結果は同じとは限らない。ほかの縮退(`no-audio`・`decode-failed`
		// など)は素材の中身で決まるので控える。解析の effect も同じ `src` を読み直して
		// 走り直し、そのとき `analyzedSrc` が空なら解析し直す(この effect が先に走って
		// 控えを捨てる前提は、`src` が変わったときに捨てるのと同じ)。`waveform` は
		// 追跡しない ―― 追跡すると結果が届くたびにこの effect が走り、再生状態まで落とす。
		const retryUnreadable = reopened && untrack(() => waveform)?.state === 'unreadable';
		if (!reopened || retryUnreadable) {
			waveform = null;
			waveformAnalyzing = false;
			analyzedSrc = null;
		}
		// The spectrum's audio follows the same rule as the waveform's (requirement #91 contract 9 / 10).
		if (!reopened || untrack(() => spectrumSource)?.state === 'unreadable') {
			spectrumSource = null;
			spectrumAnalyzing = false;
			spectrumAnalyzedSrc = null;
			peakHolds = [];
		}
		// 窓は特定の素材の中の位置なので、素材が変われば意味を失う(要件#47 契約①)。
		// 等倍・先頭へ戻す ―― 前の動画の 40 倍の窓を次の動画に当てても、そこに何がある
		// かは誰にも判らない。窓は波形の控えと違い、開き直しでも戻す(要件#37 追補b の
		// 「初めて開いたときと同じ状態」)。
		waveformZoom = 1;
		waveformWindowStart = 0;
	});

	// 設計どおりのプレースホルダ(mkv/avi)も、出した時点で「表示できた」に入れる
	// (要件#64 追補f 改訂 f-2)。追うのは uri だけ=その URI で作られた・URI が変わった時点で
	// 呼ぶ。`loadFailed` は読まないので、再生の失敗(エラーの表示)の枝とは混ざらない。
	// callback は追わない ―― 呼んだ先(ページ)の状態まで、この effect の依存に入れないため。
	$effect(() => {
		void uri;
		if (mode === 'unsupported-container') {
			untrack(() => onDisplayed?.());
		}
	});

	// 連射タイマーはコンポーネントより長生きしうる(ボタンを押したまま別の文書へ
	// 移る)。破棄のときに必ず止める。
	$effect(() => stopRepeat);

	/**
	 * フレーム索引を取りに行く(契約②)。失敗は null =縮退で、再生そのものは止めない。
	 *
	 * 引くのは版数付きの `src` に反応させる — ディスク上のファイルが差し替われば
	 * サンプルテーブルも別物になる。
	 */
	$effect(() => {
		const target = uri;
		void src;
		void frameIndexTries;
		if (mode !== 'inline') {
			frameIndex = null;
			return;
		}

		let cancelled = false;
		frameIndex = null;
		void loadFrameIndex(target).then((index) => {
			if (!cancelled) frameIndex = index;
		});
		return () => {
			cancelled = true;
		};
	});

	/**
	 * 波形の解析(要件#44 契約②③)。
	 *
	 * 走るのは**この `src` をまだ解析していないとき**で、開閉の条件は無い ―― 波形は
	 * 常時表示(契約①)なので、動画を開いた時点が解析の起点になる。追跡するのは
	 * `src` と再生形式の2つだけ:尺や `<video>` の状態まで追うと、解析中に尺が判った
	 * 瞬間に effect が再実行され、自分が始めた解析を巻き添えで打ち切ってしまう
	 * (要件#41 実装備考の整理)。
	 *
	 * 音声トラックの事前判定にはメタデータが要るが、その到達を**依存には入れない** ――
	 * 依存に入れると上と同じ自己打ち切りが起きる。代わりに effect 内の非同期フローで
	 * `loadedmetadata` を待ち、届いてから `detectAudioTrack` を引く(契約②)。
	 *
	 * 途中で打ち切られたら控えを戻す(次の実行が解析をやり直せるように)。
	 *
	 * リモートでは、再生が始められるようになってから読み、量が多ければ読む前に聞く(要件133 契約14)。
	 */
	$effect(() => {
		const key = src;
		const analyzable = playback.analyzable;
		if (!analyzable || analyzedSrc === key) return;

		const target = untrack(() => uri);
		const el = untrack(() => video);

		analyzedSrc = key;
		waveform = null;
		waveformAnalyzing = true;
		// The movie's audio is extracted once for the waveform and the spectrum (requirement #91 contract 9).
		const seat = extractionShare.join(key);

		let settled = false;
		let cancelled = false;
		/** メタデータ待ちを途中で解く手。待っていないときは undefined。 */
		let abortWait: (() => void) | undefined;

		void (async () => {
			await waitForMetadata(el, (abort) => (abortWait = abort));
			abortWait = undefined;
			if (cancelled) return;

			// await をまたいだ読みは依存にならない(追跡は effect の同期実行の間だけ)。
			// untrack はその意図を明示するためのもの。
			const seconds = untrack(() => (barDuration > 0 ? barDuration : null));
			const result = await analyzeWaveform(target, {
				durationSeconds: seconds,
				hasAudioTrack: detectAudioTrack(el),
				decode: decodeWaveformAudio,
				extract: seat.extract,
				loadSource: remote ? seat.extract : undefined,
			});
			settled = true;
			seat.leave();
			if (cancelled) return;
			waveform = result;
			waveformAnalyzing = false;
		})();

		return () => {
			cancelled = true;
			abortWait?.();
			seat.leave();
			// 結果が届く前に打ち切られたぶんは控えを戻す ―― 次の実行が解析を
			// やり直せるように。**`waveformAnalyzing` は降ろさない**:
			// 降ろすと「結果なし・解析中でもない」という宙ぶらりんの帯が残り得る
			// (契約⑤の「帯は必ず何かを語る」を状態機械の側でも守る)。
			if (!settled) analyzedSrc = null;
		};
	});

	/**
	 * The spectrum's audio (requirement #91 contract 1 / 3 / 10): the waveform's routes, decoded at 32 kHz. Runs only
	 * while the band is shown and this `src` has not been analysed; like the waveform it waits for the metadata outside
	 * the tracked dependencies, and a run cut short gives its claim back so the next run starts again.
	 */
	$effect(() => {
		const key = src;
		const analyzable = playback.analyzable;
		const wanted = spectrumShown;
		if (!analyzable || !wanted || spectrumAnalyzedSrc === key) return;

		const target = untrack(() => uri);
		const el = untrack(() => video);

		spectrumAnalyzedSrc = key;
		spectrumSource = null;
		spectrumAnalyzing = true;
		peakHolds = [];
		const seat = extractionShare.join(key);

		let settled = false;
		let cancelled = false;
		let abortWait: (() => void) | undefined;

		void (async () => {
			await waitForMetadata(el, (abort) => (abortWait = abort));
			abortWait = undefined;
			if (cancelled) return;
			const seconds = untrack(() => (barDuration > 0 ? barDuration : null));
			const result = await analyzeSpectrumSource(target, {
				durationSeconds: seconds,
				hasAudioTrack: detectAudioTrack(el),
				decode: decodeSpectrumAudio,
				extract: seat.extract,
				loadWav: extractWaveformAudio,
				loadSource: remote ? seat.extract : undefined,
			});
			settled = true;
			seat.leave();
			if (cancelled) return;
			spectrumSource = result;
			spectrumAnalyzing = false;
		})();

		return () => {
			cancelled = true;
			abortWait?.();
			seat.leave();
			if (!settled) spectrumAnalyzedSrc = null;
		};
	});

	/**
	 * The spectrum at the playback position (contract 6 / 7): the lanes move with `position` (every presented frame
	 * while playing, every seek while paused), the peak-hold lines follow them, and the canvas is drawn again. The
	 * size and the theme are read here too, so a drag or a theme change redraws.
	 */
	$effect(() => {
		const lanes = spectrumDbLanes;
		const canvas = spectrumCanvas;
		const width = spectrumWidth;
		const height = spectrumCanvasHeight;
		void appearanceTick;
		let peaks: Float32Array[] | null = null;
		if (lanes) {
			if (peakHolds.length !== lanes.length) peakHolds = lanes.map((db) => createPeakHold(db.length));
			const now = performance.now();
			peaks = lanes.map((db, i) => updatePeakHold(peakHolds[i], db, now));
		}
		if (!canvas || width <= 0) return;
		drawSpectrum(canvas, lanes, peaks, width, height);
	});

	/** A seek (the bar, the waveform, a frame step) forgets the held peaks (contract 6). */
	$effect(() => {
		const el = video;
		if (!el) return;
		const onSeeking = () => {
			for (const hold of peakHolds) resetPeakHold(hold);
		};
		el.addEventListener('seeking', onSeeking);
		return () => el.removeEventListener('seeking', onSeeking);
	});

	/** The band's divider drag (contract 2): the waveform divider's way, the spectrum's own range and key. */
	function startSpectrumResize(event: PointerEvent): void {
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const block = (stage?.offsetHeight ?? 0) + (controls?.offsetHeight ?? 0);
		const freeSpace = Math.max(0, (pane?.clientHeight ?? 0) - block);
		spectrumDragStart = { height: spectrumHeight, y: event.clientY, freeSpace };
		resizingSpectrum = true;
		event.preventDefault();
	}

	function moveSpectrumResize(event: PointerEvent): void {
		const start = spectrumDragStart;
		if (!resizingSpectrum || !start) return;
		spectrumHeight = dragSpectrumHeight(start.height, start.y - event.clientY, start.freeSpace, window.innerHeight);
	}

	function endSpectrumResize(event: PointerEvent): void {
		if (!resizingSpectrum) return;
		resizingSpectrum = false;
		spectrumDragStart = null;
		const handle = event.currentTarget as HTMLElement;
		if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
		saveSpectrumHeight(spectrumHeight);
	}

	// The setting (shown / hidden) and the report to Rust that this window shows a video (contract 11);
	// the saved band height and the window-height clamp (contract 2).
	onMount(() => {
		spectrumShown = currentSpectrumShown();
		const off = subscribeSpectrumShown((shown) => (spectrumShown = shown));
		setSpectrumAvailable(true);
		spectrumHeight = loadSpectrumHeight(window.innerHeight);
		const handleWindowResize = () => {
			spectrumHeight = clampSpectrumHeight(spectrumHeight, window.innerHeight);
		};
		window.addEventListener('resize', handleWindowResize);
		return () => {
			off();
			setSpectrumAvailable(false);
			window.removeEventListener('resize', handleWindowResize);
		};
	});

	/**
	 * 帯の描画(契約②)。波形が変わったときと幅・高さが変わったときだけ描き直す ――
	 * 再生ヘッドは別の要素なので、毎フレーム canvas を描き直す必要がない。
	 *
	 * 高さ(要件#42)は**この effect の本体で読んで引数で渡す**。`drawWaveform` の中で
	 * モジュールスコープの値を読む形にすると Svelte の依存追跡から漏れ、ドラッグで
	 * 高さを変えても canvas が古い高さのまま残る。倍率と窓(要件#47)も同じ理由で
	 * ここで読む(窓の包絡は `waveformLanes` 経由)―― canvas の実寸は据え置きのまま
	 * 中身だけを描き替えるので(契約⑨)、この effect が走り直すことが「拡大が画面に
	 * 出る」唯一の経路になる。包絡の集め直しは倍率と窓が変わったときだけで、高さの
	 * ドラッグでは走らない(要件#50 追補f)。
	 * 解析尺と横軸の尺(要件#47 追補b)も同じ理由でここで読む ―― 等倍の山の割り付け幅が
	 * この2つで決まる。
	 */
	$effect(() => {
		const canvas = waveformCanvas;
		const result = waveform;
		const width = waveformWidth;
		const height = waveformHeight;
		const zoom = waveformZoom;
		const axisSeconds = barDuration;
		// 見え方(テーマ・モード・OS の外観)が変わったら色を引き直して描き直す(要件#56 第2段 (e))。
		void appearanceTick;
		if (!canvas || width <= 0) return;
		const ready = result?.state === 'ready' ? result : null;
		// 等倍のレーンは解析したバッファ全体(末尾の詰め物込み)を割ったものなので、
		// 山だけを解析尺/横軸の尺で伸縮した幅に割り付けて時刻に合わせる(追補b)。
		const laneWidth = waveformLaneDrawWidth(zoom, width, ready?.durationSeconds, axisSeconds);
		// 解析中と縮退のときは `waveformLanes` が null =消す ―― 前の動画の波形が
		// 残ったまま「解析中」と出ていたら、どちらの音を見ているのか判らない。
		drawWaveform(canvas, waveformLanes, width, height, laneWidth);
	});

	/**
	 * 帯の上端ハンドルのドラッグ(要件#42)。作法は要件#9 の `.pane-divider` と同じで、
	 * ポインタを捕捉して window への購読を持たずに済ませる。
	 */
	function startWaveformResize(event: PointerEvent): void {
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		// 塊(stage + controls)が pane に対して余らせている高さ。中央寄せなので
		// この余白は上下へ半分ずつ配られており、帯を伸ばせる「ただの余地」がこれだけある。
		const block = (stage?.offsetHeight ?? 0) + (controls?.offsetHeight ?? 0);
		const freeSpace = Math.max(0, (pane?.clientHeight ?? 0) - block);
		dragStart = { height: waveformHeight, y: event.clientY, freeSpace };
		resizingWaveform = true;
		event.preventDefault(); // ドラッグ中のテキスト選択を抑止
	}

	function moveWaveformResize(event: PointerEvent): void {
		const start = dragStart;
		if (!resizingWaveform || !start) return;
		// d = 上向きの移動量。開始時キャプチャからの差分だけを渡す(契約④)。
		const d = start.y - event.clientY;
		waveformHeight = dragWaveformHeight(start.height, d, start.freeSpace, window.innerHeight);
	}

	function endWaveformResize(event: PointerEvent): void {
		if (!resizingWaveform) return;
		resizingWaveform = false;
		dragStart = null;
		const handle = event.currentTarget as HTMLElement;
		if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
		// 保存はドラッグ確定時のみ(要件#9 と同じ理由 ―― 途中経過を保存値にしない)。
		saveWaveformHeight(waveformHeight);
	}

	/**
	 * 見え方(テーマ・モード・OS の外観)が変わった回数(要件#56 契約 7 第2段 (e)・AudioViewer と
	 * 同じ)。canvas の中身はトークンの変化に自動では追従しないので、描画の effect がこれを読み、
	 * 増えるたびに `drawWaveform` が今の色を引き直す。
	 */
	let appearanceTick = $state(0);

	/** 新しい色が当たってから(`theme_changed` なら `applyTheme` の後)描き直させる。 */
	function redrawWaveform(): void {
		requestAnimationFrame(() => {
			appearanceTick += 1;
		});
	}

	// マウント中だけ見え方の変化を購読する(解除は戻り値の関数)。
	onMount(() => {
		let stop: (() => void) | null = null;
		let disposed = false;
		void observeAppearance(() => redrawWaveform()).then((off) => {
			if (disposed) off();
			else stop = off;
		});
		return () => {
			disposed = true;
			stop?.();
		};
	});

	// 保存値の復元と、ウインドウ高の変化への追従(要件#42)。起動ごと(= 新規
	// ウインドウごと)にこの onMount が走るので、再起動にも新規ウインドウにも同じ
	// 保存値が効く。clamp をモジュールのトップで呼ばないのは、SSR / テストで
	// window が居ないため。
	onMount(() => {
		waveformHeight = loadWaveformHeight(window.innerHeight);
		const handleWindowResize = () => {
			// ウインドウが縮んだときは上限40%に収め直す。保存はしない ――
			// 保存値はユーザーが選んだ高さであって、ウインドウ都合の縮小ではない。
			waveformHeight = clampWaveformHeight(waveformHeight, window.innerHeight);
		};
		window.addEventListener('resize', handleWindowResize);
		return () => window.removeEventListener('resize', handleWindowResize);
	});

	/**
	 * この動画に音声があるか(契約⑤の事前判定)。
	 *
	 * **判らないときは `null`** ―― `audioTracks` はメタデータが届く前は空なので、
	 * 早すぎる問い合わせを「音声なし」と読むと、音のある動画の波形が出なくなる。
	 * `audioTracks` を持たない環境も同じ扱いで、その先の解析に判断を委ねる。
	 */
	/**
	 * メタデータの到達を待つ(要件#44 契約②)。
	 *
	 * 解析 effect の依存に `<video>` の状態を入れない代わりに、非同期フローの側で
	 * 一度だけ待つ。**待ちは必ず解ける**ようにしてある ―― 既に届いていれば即座に、
	 * 読み込みに失敗すれば `error` で。要素そのものが居ないときも待たない
	 * (その先の `detectAudioTrack` が null =「判らない」を返し、解析の分岐に委ねる)。
	 *
	 * `onAbort` には「待ちを外から解く手」を預ける ―― effect が打ち切られたときに
	 * 購読を残さないため。
	 */
	function waitForMetadata(
		el: HTMLVideoElement | undefined,
		onAbort: (abort: () => void) => void,
	): Promise<void> {
		if (!el || el.readyState >= el.HAVE_METADATA) return Promise.resolve();
		return new Promise<void>((resolve) => {
			const done = () => {
				el.removeEventListener('loadedmetadata', done);
				el.removeEventListener('error', done);
				resolve();
			};
			el.addEventListener('loadedmetadata', done);
			el.addEventListener('error', done);
			onAbort(done);
		});
	}

	function detectAudioTrack(el: HTMLVideoElement | undefined): boolean | null {
		if (!el || el.readyState < el.HAVE_METADATA) return null;
		const tracks = (el as HTMLVideoElement & { audioTracks?: { length: number } }).audioTracks;
		// 空(length 0)は「音声なし」の証拠にならない ―― WebKit は audioTracks の充填が
		// loadedmetadata より遅れることがあり、この時点の 0 を false と読むと音のある動画が
		// 全部 no-audio 縮退になる(2026-09-02 実機=backlog 102)。真の no-audio 判定は
		// 抽出コマンドの応答(mov/mp4 は Rust パーサ)に委ねる ―― 契約⑤の fail-open と同じ読み。
		if (tracks && typeof tracks.length === 'number' && tracks.length > 0) return true;
		return null;
	}

	/**
	 * いま描くべきレーンの包絡(要件#47 契約⑦⑨)。
	 *
	 * **等倍のときは解析済みの `lanes` をそのまま返す** ―― 再バケット化を通しても同じ絵に
	 * なる(`windowPeaks` の等価性契約)が、通さないほうが速く、「拡大機能を足しても
	 * 等倍の帯は一切変わらない」が構造で判る。
	 *
	 * 拡大時は生標本から窓を切り直す。生標本を持たない素材(保持上限超過=契約⑦の縮退)は
	 * 粗レベルから作る ―― 包絡はやや太る(生由来を包含する)が、**山を実際より小さく
	 * 見せない**向きの誤差なので、カット位置を探す用途では嘘にならない。材料がどちらも
	 * 無ければ等倍の絵へ倒す(fail-open=帯が空白になるより古い倍率の絵のほうがまだ読める)。
	 */
	function windowLanes(
		result: WaveformResult & { state: 'ready' },
		zoom: number,
		start: number,
		seconds: number,
	): WaveformPeaks[] {
		if (zoom <= 1 || !(seconds > 0)) return result.lanes;

		const rate = result.sampleRate ?? 0;
		if (!(rate > 0)) return result.lanes;

		const samples = result.samples;
		if (samples) {
			return samples.map((lane) => windowPeaks(lane, rate, start, seconds, WAVEFORM_BUCKETS));
		}
		const coarse = result.coarse;
		if (coarse) {
			return coarse.map((lane) =>
				windowPeaksFromCoarse(lane, rate, start, seconds, WAVEFORM_BUCKETS),
			);
		}
		return result.lanes;
	}

	/**
	 * 倍率を変える(要件#47 契約④)。判定は `zoomWaveformAtAnchor` が全部持ち、ここは
	 * 「どこを固定点にするか」だけを決める。
	 *
	 * ボタン(×2 / ÷2 / 等倍)のアンカーは**帯の中央** ―― 押した指はボタンの上にあって
	 * 帯の上にないので、いま真ん中に見えているものが真ん中に残るのが素直。ホイールの
	 * アンカーはポインタ位置(呼び出し側が渡す)。
	 */
	function applyWaveformZoom(nextZoom: number, anchorX: number): void {
		const next = zoomWaveformAtAnchor(
			waveformZoom,
			waveformWindowStart,
			nextZoom,
			anchorX,
			waveformWidth,
			barDuration,
			waveformMinWindow,
		);
		waveformZoom = next.zoom;
		waveformWindowStart = next.windowStart;
	}

	/** ×2 / ÷2 / 等倍ボタン(契約④)。倍率の上下限と窓の解き直しは純関数側の仕事。 */
	function zoomWaveformBy(factor: number): void {
		applyWaveformZoom(waveformZoom * factor, waveformWidth / 2);
	}

	function resetWaveformZoom(): void {
		applyWaveformZoom(1, waveformWidth / 2);
	}

	/**
	 * 帯の上のホイール(要件#47 契約④)。
	 *
	 * - **Option+ホイール** = 倍率(追補a=2026-09-03 由谷指示。ctrl+ホイールは macOS の
	 *   画面拡大に取られるため使わない)。アンカーはポインタの x ―― 摘まんだところが
	 *   動かないのが体感の要
	 * - **ctrl+ホイール** = 何もしない(`preventDefault` もせず OS の画面拡大に譲る)。
	 *   トラックパッドのピンチは WebKit では ctrl+wheel として届くため v1 では拾わない(v2 候補)
	 * - **Shift+ホイール / 横成分** = 窓の横送り
	 *
	 * 幅は `bind:clientWidth` で測った横軸の器の幅を使う。`getBoundingClientRect().width` は
	 * ここでは使えない ―― x の起点(`rect.left`)だけをそこから取る。起点は帯ではなく
	 * canvas(=横軸)の左端(要件#41 追補g 契約3)―― 帯の左端から測ると余白のぶん
	 * アンカーがずれ、摘まんだ点が動いてしまう。
	 *
	 * `preventDefault` は扱った操作にだけ掛ける(Option+ホイールは倍率変更そのもの、
	 * 横成分は履歴の戻る/進むを止める)。ctrl+ホイールと素の縦回しには触らない。
	 */
	function onWaveformWheel(event: WheelEvent): void {
		if (barDuration <= 0) return;
		if (event.ctrlKey) return;

		if (event.altKey) {
			event.preventDefault();
			if (!waveformCanvas) return;
			const delta = normalizeWheelDelta(event.deltaY, event.deltaMode);
			const bounds = waveformCanvas.getBoundingClientRect();
			applyWaveformZoom(waveformZoom * wheelZoomFactor(delta), event.clientX - bounds.left);
			return;
		}

		// Shift+ホイールは環境によって横成分に載る場合と縦成分のままの場合がある
		// (WebKit は前者・そうでない環境もある)ので、両方を横送りとして読む。
		const raw = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
		if (raw === 0) return;

		event.preventDefault();
		waveformWindowStart = scrollWaveformWindow(
			waveformWindowStart,
			waveformSeconds,
			barDuration,
			normalizeWheelDelta(raw, event.deltaMode),
			waveformWidth,
		);
	}

	/**
	 * 再生位置に窓を追従させる(要件#47 契約⑥)。
	 *
	 * 窓の中に居る間は動かさない ―― 毎フレーム窓が流れると波形の形が読めない。外へ
	 * 出た瞬間だけ送る。等倍のときは窓の概念が無いので何もしない。追従のオン/オフ UI は
	 * v1 では設けない(契約⑥)。
	 */
	function followWaveform(seconds: number): void {
		if (waveformZoom <= 1) return;
		waveformWindowStart = followWaveformWindow(
			seconds,
			waveformWindowStart,
			waveformSeconds,
			barDuration,
		);
	}

	/**
	 * エンベロープ帯を描く(契約②・追補d)。
	 *
	 * レーンの縦の器は `laneBoxes`・その中の矩形は `peakRects` が決め、ここは器の
	 * 高さで矩形を作って `y` だけずらして塗る ―― レーンが1本でも2本でも同じ道を
	 * 通り、帯の総高は変わらない。
	 *
	 * 色はテーマ変数を CSS 側で canvas に載せ、その計算値を読む(`color` が波形・
	 * `--color-border` が区切り線)―― canvas の中身はテーマの切り替えに自動では
	 * 追従しないので、描き直しのたびに現在の色を引き直す。
	 *
	 * `laneWidth` はレーンの山を割り付ける幅(要件#47 追補b)。canvas の実寸と境目の線は
	 * 帯の幅 `width` のまま ―― はみ出した末尾は canvas の外で描かれない。
	 */
	function drawWaveform(
		canvas: HTMLCanvasElement,
		lanes: WaveformPeaks[] | null,
		width: number,
		height: number,
		laneWidth: number,
	): void {
		const ratio = window.devicePixelRatio || 1;
		canvas.width = Math.max(1, Math.round(width * ratio));
		canvas.height = Math.max(1, Math.round(height * ratio));

		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, width, height);
		if (!lanes || lanes.length === 0) return;

		const style = getComputedStyle(canvas);
		const waveColor = style.color;
		const dividerColor = style.getPropertyValue('--color-border').trim() || waveColor;

		const boxes = laneBoxes(lanes.length, height);
		for (let i = 0; i < boxes.length; i++) {
			const box = boxes[i];
			ctx.fillStyle = waveColor;
			for (const rect of peakRects(lanes[i], laneWidth, box.h)) {
				// バケットが画素より細かいときでも隙間を作らない。無音(高さ0)も
				// 中央線として1px 残す — 「音が無い区間」も形の一部。
				ctx.fillRect(rect.x, box.y + rect.y, Math.max(rect.w, 1), Math.max(rect.h, 1));
			}
			// レーンの境目に細い線を1本。L と R が地続きに見えると、上下 どちらの
			// 山を見ているのか判らなくなる。
			if (i > 0) {
				ctx.fillStyle = dividerColor;
				ctx.fillRect(0, box.y, width, 1);
			}
		}
	}

	/**
	 * 波形クリックでシーク(要件#41 契約⑥・要件#47 契約⑤)。
	 *
	 * 跳び先は `waveformZoomSeekTime` ―― 窓と倍率を通して時刻を出したあとは要件#37 の
	 * 吸着経路(`nearestFrame` → `seekTimeForFrame`)なので、拡大していてもシークバーを
	 * 離したときと同じフレームに着く。**等倍では従来の `waveformSeekTime` と完全に一致
	 * する**(窓 = 全尺のときの等式契約)ので、拡大機能を足しても等倍の着地は動かない。
	 * 映像が一緒に動くのは `currentTime` 代入の既存経路のまま(追加実装なし)。
	 *
	 * 控え(`requestedFrame`)と初期シークの扱いは `onScrubCommit` と同じ形。
	 *
	 * 受け口は帯全体で、x と幅は canvas(=横軸)の rect から取る(要件#41 追補g 契約5・6)。
	 * 左右の余白で押すと x が横軸の外に出て、写像の clamp が窓の端へ寄せる ―― 等倍なら
	 * 先頭/末尾で、端へのシークも同じ吸着経路を通る(シークバーを端で離したときと同じ着地)。
	 */
	function onWaveformClick(event: MouseEvent): void {
		const el = video;
		const canvas = waveformCanvas;
		if (!el || !canvas || barDuration <= 0) return;

		const bounds = canvas.getBoundingClientRect();
		const x = event.clientX - bounds.left;
		const start = waveformWindowStart;
		const seconds = waveformSeconds;

		initialSeekPending = false;
		const index = frameIndex;
		requestedFrame = index
			? nearestFrame(index, windowXToTime(x, bounds.width, start, seconds))
			: null;
		el.currentTime = waveformZoomSeekTime(x, bounds.width, start, seconds, index);
		// クリックで窓の外へ跳んだときも窓が付いていく(契約⑥の追従規則は前後どちらも同じ)。
		followWaveform(el.currentTime);
	}

	/**
	 * 先頭フレームを静止表示させる初期シーク(要件#39 契約①③)。
	 *
	 * 開いたばかりの `<video>` は最初のフレームを描かず黒いままなので、こちらから
	 * 先頭フレームの中へ跳ばせる。跳ばすだけで、再生状態には触れない — `play()` も
	 * `muted` も呼ばないので自動再生しない・音も出ない(契約②)。
	 *
	 * 索引の到着前後で二段構え: メタデータが揃った時点でまず縮退値を当てて黒を消し、
	 * 索引が届いたら精密値へ寄せ直す。どちらも frame 0 の内側なので見た目は動かず、
	 * 索引の来ない動画(webm)でも先頭フレームは出る。
	 */
	function applyInitialSeek(el: HTMLVideoElement): void {
		// ユーザーが触った後(再生中・シーク済み)には割り込まない(契約⑤)。
		if (!initialSeekPending || !el.paused) return;
		el.currentTime = initialSeekTime(frameIndex);
		// 精密値まで寄せたら役目は終わり。索引待ちの間は縮退値のまま次を待つ。
		if (frameIndex) initialSeekPending = false;
	}

	/**
	 * 索引が後から届いたときの寄せ直し。
	 *
	 * メタデータより先に索引が届いた場合はまだシークできない(`currentTime` への代入が
	 * 効かない)ので、そのときは何もせず `loadedmetadata` 側の一手に任せる — あちらも
	 * 同じ `applyInitialSeek` を通り、その時点の索引で精密値を当てる。
	 */
	$effect(() => {
		const el = video;
		if (!el || !frameIndex || el.readyState < el.HAVE_METADATA) return;
		applyInitialSeek(el);
	});

	/**
	 * 表示位置の駆動(契約③)。
	 *
	 * `requestVideoFrameCallback` は「いま画面に出ているフレームの提示時刻」を渡して
	 * くれる唯一の口で、これを提示時刻列へ表引きすると表示と実フレームが構造的に一致する
	 * (`currentTime` を fps 倍して丸める方式だと境界で1フレームずれる)。rVFC を持たない
	 * 環境では `timeupdate` に落とす — 精度は落ちるが再生とシークは動く(fail-open)。
	 */
	$effect(() => {
		const el = video;
		if (!el) return;

		if (typeof el.requestVideoFrameCallback !== 'function') {
			const onTimeUpdate = () => report(el.currentTime);
			el.addEventListener('timeupdate', onTimeUpdate);
			el.addEventListener('seeked', onTimeUpdate);
			return () => {
				el.removeEventListener('timeupdate', onTimeUpdate);
				el.removeEventListener('seeked', onTimeUpdate);
			};
		}

		let handle = 0;
		let cancelled = false;
		const onFrame = (_now: number, metadata: { mediaTime: number }) => {
			if (player.frameShown(metadata.mediaTime)) report(metadata.mediaTime);
			if (!cancelled) handle = el.requestVideoFrameCallback(onFrame);
		};
		handle = el.requestVideoFrameCallback(onFrame);

		// 停止中のシークは新しいフレームの提示を伴わない=rVFC が鳴らないので、
		// そのままだと `position` が動かない(スライダーを離した瞬間に古い位置へ
		// 戻る=「停止中はシークできない」)。読み直しの一手を `seeked` に足す
		// (rVFC の置き換えではなく併設 — 再生中の精度は rVFC のまま)。
		// `loadedmetadata` は初回の位置合わせ(索引前の縮退値でも先頭を指す)。
		const onSeeked = () => report(el.currentTime);
		el.addEventListener('seeked', onSeeked);
		el.addEventListener('loadedmetadata', onSeeked);

		return () => {
			cancelled = true;
			el.cancelVideoFrameCallback(handle);
			el.removeEventListener('seeked', onSeeked);
			el.removeEventListener('loadedmetadata', onSeeked);
		};
	});

	/**
	 * 止まったシークの見張り(要件#37 追補i・Issue #788)。
	 *
	 * 見えている間に作られた一時停止中の `<video>` は、ページが一度 hidden になると WebKit に
	 * デコーダを捨てられ、そのあとの精密シークが終わらない(`seeking` が true のまま・後に
	 * 続くシークも保留に積まれる)。直るのは `play()` か要素の作り直しだけなので、止まったら
	 * 同じ `src` のまま要素を作り直す(`rebuildStalledVideo`)。
	 *
	 * 判定(契約1): この要素が作られてから一度でも hidden を経験していて、ページが visible の
	 * 間に `seeking` が `STALLED_SEEK_MS` 続いたら止まったとみなす。hidden の間は数えず、
	 * visible に戻るたびに 0 から数え直す。新しいシークの要求(`seeking`)でも 0 から数え直す
	 * ―― 前のシークは新しいシークに取って代わられており(HTML の seek の手順)、止まって
	 * いるかを問うのは最後の要求だから。ドラッグや長押しの最中に要素を替えないためでもある。
	 * 作られた時点で hidden だった要素は、次に hidden になるまで「経験した」に入れない
	 * (契約1 の実装裁量。そうした要素は止まらないことが分かっている)。
	 *
	 * 追うのは `video` だけ。要素が替われば、古い要素のタイマーと購読はここで外れる。
	 */
	$effect(() => {
		const el = video;
		if (!el) return;

		let hiddenSeen = false;
		let timer: ReturnType<typeof setTimeout> | null = null;

		const disarm = () => {
			if (timer !== null) {
				clearTimeout(timer);
				timer = null;
			}
		};
		/** 条件がそろっていれば 0 から数え始める。そろっていなければ止めるだけ。 */
		const arm = () => {
			disarm();
			if (!hiddenSeen || document.visibilityState !== 'visible' || !el.seeking) return;
			timer = setTimeout(onStalled, STALLED_SEEK_MS);
		};
		const onStalled = () => {
			timer = null;
			if (!el.seeking || document.visibilityState !== 'visible') return;
			if (remote) {
				// 読めるのを待っているシークは、止まったのではない。再生中のシークも止まらない(直すのに作り直しは要らない)。
				if (!el.paused) return;
				if (player.status !== null) {
					arm();
					return;
				}
			}
			// 1 つの行き先につき作り直しは 1 回まで(契約4)。作り直した要素でも止まったら、
			// 利用者が新しくシークするまで何もしない。
			if (stalledSeekRebuilt) return;
			rebuildStalledVideo(el.currentTime);
		};
		const onSeeking = () => {
			// リモートではシークが終わるまで長いことがある。その間、つまみを前の位置に戻さない。
			if (remote) position = el.currentTime;
			// 作り直しの戻し(`restoreStalledSeek`)は同じ行き先の続き。それ以外のシークは
			// 新しいシークなので、作り直しの回数を 1 から数え直す(契約4)。
			const restoring = stalledSeekRestoring;
			stalledSeekRestoring = null;
			const isRestore =
				restoring !== null &&
				restoring.el === el &&
				Math.abs(el.currentTime - restoring.target) < 1e-6;
			if (!isRestore) stalledSeekRebuilt = false;
			arm();
		};
		const onVisibilityChange = () => {
			if (document.visibilityState === 'hidden') {
				hiddenSeen = true;
				disarm();
			} else {
				arm();
			}
		};

		el.addEventListener('seeking', onSeeking);
		el.addEventListener('seeked', disarm);
		document.addEventListener('visibilitychange', onVisibilityChange);
		return () => {
			disarm();
			el.removeEventListener('seeking', onSeeking);
			el.removeEventListener('seeked', disarm);
			document.removeEventListener('visibilitychange', onVisibilityChange);
		};
	});

	/**
	 * 止まった要素を作り直す(要件#37 追補i 契約2・3)。
	 *
	 * 世代だけを進めて `src` は変えないので、開き直しの effect(追補a・b・e)・索引の取得・
	 * 波形の解析はどれも走らない(いずれも `src` しか見ていない)。尺(`mediaDuration`・
	 * `durationSrc`)・波形のズームと窓はそのまま残り、消音は `muted={audioMuted}` で新しい
	 * 要素へ渡る。
	 *
	 * 行き先は止まった要素の `currentTime` ―― シーク中は最後に要求した位置を返すので、
	 * 止まっている間に重ねて要求された位置もここに入る。新しい要素の `loadedmetadata` で
	 * そこへシークし直す(`restoreStalledSeek`)。表示は作り直しの間も行き先を示す(`position` を
	 * 行き先へ。先頭へは戻さない)。`play()` は呼ばない(一時停止のまま・由谷の決定 (b))ので、
	 * 再生中の表示も降ろす ―― 外される要素の `pause` を待たない。
	 */
	function rebuildStalledVideo(target: number): void {
		stalledSeekRebuilt = true;
		stalledSeekTarget = target;
		playing = false;
		report(target);
		videoGeneration += 1;
	}

	/**
	 * 作り直した要素を止まったシークの行き先へ戻す(要件#37 追補i 契約2)。作り直しでなければ
	 * 何もせず false を返し、呼び手は初期シーク(要件#39)へ進む。
	 */
	function restoreStalledSeek(el: HTMLVideoElement): boolean {
		const target = stalledSeekTarget;
		if (target === null) return false;
		stalledSeekTarget = null;
		stalledSeekRestoring = { el, target };
		el.currentTime = target;
		return true;
	}

	/**
	 * 素材パネルが開いた直後の一押し(要件#40 契約⑪)。
	 *
	 * 停止中は rVFC が鳴らないので、パネルを開いても次の再生まで位置が届かない。
	 * 受け口が付いた時点(=パネルが開いた時点)で現在位置を一度だけ上げる。
	 * `position` は追跡しない ―― 追跡すると閉じている間もこの effect が毎フレーム走り、
	 * 「閉時は上げない」の意味が無くなる。
	 */
	$effect(() => {
		const notify = onPositionChange;
		if (notify) notify(untrack(() => position));
	});

	/**
	 * 実尺の持ち上げ(要件#40 契約⑩の鮮度判定に使う)。索引があればそちらが正で、
	 * 無い動画は `<video>` の申告に従う(バーの範囲と同じ値)。
	 */
	$effect(() => {
		const seconds = barDuration;
		onDurationChange?.(seconds > 0 ? seconds : null);
	});

	/**
	 * 区間リストのクリックで区間の頭へ跳ぶ(要件#40 契約⑤)。呼ぶのは親(素材パネル)。
	 *
	 * 跳び先は `segmentStartSeconds` ―― 索引があれば要件#37 の吸着経路
	 * (`nearestFrame` → `seekTimeForFrame`)を通り、無ければ区間頭の秒そのまま。
	 * 控え(`requestedFrame`)と初期シークの扱いは `onScrubCommit` と同じ形。
	 */
	export function seekToSegmentStart(segment: ProvenanceSegment): void {
		const el = video;
		if (!el) return;

		initialSeekPending = false;
		const index = frameIndex;
		requestedFrame = index ? nearestFrame(index, segment.start.sec) : null;
		el.currentTime = segmentStartSeconds(segment, index);
	}

	/** 新しい提示時刻が届いた。狙ったフレームに実位置が追いついたら控えを捨てる。 */
	function report(mediaTime: number): void {
		position = mediaTime;
		onPositionChange?.(mediaTime);
		// 拡大中に再生が窓の外へ出たら窓を送る(要件#47 契約⑥)。
		followWaveform(mediaTime);
		if (
			requestedFrame !== null &&
			frameIndex &&
			frameNumberForMediaTime(frameIndex, mediaTime) === requestedFrame
		) {
			requestedFrame = null;
		}
	}

	/**
	 * OS の既定アプリへ渡す(要件#19 / #21 と同じ opener 経路)。計画は純関数側が
	 * 持ち、ここは呼ぶだけ。失敗しても警告に留める — 既定アプリが応えないことはある。
	 */
	async function openExternally(): Promise<void> {
		if (!externalPlan) return;
		try {
			await openPath(externalPlan.path);
		} catch (err) {
			console.warn(`open_path failed for ${uri}:`, err);
		}
	}

	function togglePlay(): void {
		if (player.held) {
			initialSeekPending = false;
			player.togglePlay();
			return;
		}
		const el = video;
		if (!el) return;
		initialSeekPending = false;
		if (el.paused) {
			requestedFrame = null;
			void el.play().catch((err) => console.warn(`play failed for ${uri}:`, err));
		} else {
			el.pause();
		}
	}

	function toggleMute(): void {
		const el = video;
		if (!el) return;
		el.muted = !el.muted;
	}

	// 再生速度(要件100 契約4・5)。要素ができた時・作り直された時(`{#key src}`・`{#key videoGeneration}`)と、
	// 速度を変えた時に当てる。読み込みで既定へ戻る分は `loadedmetadata` で当て直す。
	$effect(() => {
		const el = video;
		if (el) applyPlaybackSpeed(el, playbackSpeed);
	});

	// 別のファイル(`uri` が前と違う)が同じ部品に入ったら x1 に戻し、メニューを閉じる(契約5・AC-100-6
	// 「新しく開いたファイルは x1」)。ふつうのクリックで開くと今のタブの中身が差し替わり、部品は使い回される。
	// 同じ uri の読み直し(版数付きの src の差し替え・同じ src の開き直し・`{#key}` の作り直し)では保つ。
	// `$effect.pre` なので、`{#key src}` で作り直した新しい要素には、当てる `$effect` から x1 が当たる。
	let speedUri = untrack(() => uri);
	$effect.pre(() => {
		const next = uri;
		untrack(() => {
			if (next === speedUri) return;
			speedUri = next;
			playbackSpeed = DEFAULT_PLAYBACK_SPEED;
			speedMenuOpen = false;
		});
	});

	async function toggleSpeedMenu(): Promise<void> {
		if (speedMenuOpen) {
			speedMenuOpen = false;
			return;
		}
		speedMenuOpen = true;
		await tick();
		focusCheckedSpeedItem(speedMenu);
	}

	/** メニューを閉じる。`returnFocus` なら速度のボタンへフォーカスを戻す(選んだ時・Escape・Tab)。 */
	function closeSpeedMenu(returnFocus = true): void {
		speedMenuOpen = false;
		if (returnFocus) speedButton?.focus();
	}

	function chooseSpeed(rate: number): void {
		playbackSpeed = rate;
		closeSpeedMenu();
	}

	// 開いている間だけ、ボタンとメニューの外の pointerdown で変えずに閉じる(契約2)。
	$effect(() => {
		if (!speedMenuOpen) return;
		return closeOnPointerDownOutside(speedControl, () => (speedMenuOpen = false));
	});

	/**
	 * `frames` 枚ぶん送る/戻す(契約④)。
	 *
	 * 跳ぶ先はフレームの頭ちょうどではなく半フレーム内側(`seekTimeForFrame`)。
	 * 再生中のコマ送りは意味を持たないので、まず止める。
	 */
	function stepBy(frames: number): void {
		const el = video;
		const index = frameIndex;
		if (!el || !index) return;

		initialSeekPending = false;
		if (!el.paused) el.pause();
		player.forgetPlay();
		const from = requestedFrame ?? frameNumberForMediaTime(index, position);
		const target = stepFrame(index, from, frames);
		requestedFrame = target;
		el.currentTime = seekTimeForFrame(index, target);
	}

	/** ±1 ボタンの長押し連射(契約④)。押した瞬間に1歩目を出す。 */
	function startRepeat(frames: number): void {
		stopRepeat();
		stepBy(frames);
		const tick = () => {
			stepBy(frames);
			repeatTimer = setTimeout(tick, REPEAT_INTERVAL_MS);
		};
		repeatTimer = setTimeout(tick, REPEAT_DELAY_MS);
	}

	function stopRepeat(): void {
		if (repeatTimer !== null) {
			clearTimeout(repeatTimer);
			repeatTimer = null;
		}
	}

	/** 掴んでいる間は粗いまま追従させる(フレーム境界へ揃えるのは離したとき)。 */
	function onScrubInput(event: Event & { currentTarget: HTMLInputElement }): void {
		const value = Number(event.currentTarget.value);
		scrubbing = value;
		requestedFrame = null;
		initialSeekPending = false;
		if (video) video.currentTime = value;
	}

	/** 離した位置を最寄りのフレーム境界へ吸着させる(契約⑤)。 */
	function onScrubCommit(event: Event & { currentTarget: HTMLInputElement }): void {
		const value = Number(event.currentTarget.value);
		scrubbing = null;
		initialSeekPending = false;

		const el = video;
		if (!el) return;
		const index = frameIndex;
		if (!index) {
			el.currentTime = value;
			return;
		}
		const frame = nearestFrame(index, value);
		requestedFrame = frame;
		el.currentTime = seekTimeForFrame(index, frame);
	}

	/**
	 * Space / 矢印の割り当て(契約④⑧)。効くのはこのペインにフォーカスがあるときだけで、
	 * Explorer のキー操作とは競合しない。
	 *
	 * 中の `<button>` や `<input type="range">` にフォーカスが載っていても、キーは
	 * ここまで上がってくる。既定動作(ボタンの発火・スライダーの移動)を潰してから
	 * 同じ操作へ流すので、フォーカス位置で挙動が変わらない。
	 */
	function onKeyDown(event: KeyboardEvent): void {
		if (event.metaKey || event.ctrlKey || event.altKey) return;

		const speedStep = playbackSpeedKeyAction(event);
		if (speedStep !== null) {
			event.preventDefault();
			playbackSpeed = stepPlaybackSpeed(playbackSpeed, speedStep);
			return;
		}

		const action = frameKeyAction(event.key, event.shiftKey, frameIndex);
		if (!action) return;

		event.preventDefault();
		if (action.kind === 'toggle-play') togglePlay();
		else stepBy(action.frames);
	}
</script>

<!--
	要件#28 / #37 / #39: 動画はアプリ内で再生する。デコードは WebKit に任せるが、操作は
	ネイティブの `controls` ではなく自作のバー(要件#37 契約⑤の仕様置き換え)。
	編集の下見に要るのはフレーム単位の位置決めで、ネイティブ UI では出せない。
	自動再生はしない — 開いた瞬間に音が鳴らないこと自体が契約。開いた直後に見えるのは
	先頭フレームの静止画で、これは再生ではなく初期シークで作る(要件#39)。マーク・部分選択コピーは
	動画に意味がないので置かない(ImageViewer / ModelViewer と同じ整理)。
-->
<article class="video-viewer">
	<header class="video-toolbar">
		<span class="video-name" title={uri}>{fileName}</span>
		{#if mode === 'inline' && onToggleProvenance}
			<!--
				素材パネルのトグル(要件#40 契約①⑨)。インライン再生する動画にだけ出し、
				**常時有効**にする ―― マップが無いことも壊れていることも、押した先の
				パネルが説明する(押せないボタンは理由を語らない)。
			-->
			<button
				type="button"
				class="toolbar-button"
				class:active={provenanceOpen}
				title="Show or hide the Sources (provenance) panel"
				aria-pressed={provenanceOpen}
				onclick={onToggleProvenance}
			>
				Sources
			</button>
		{/if}
		<!--
			波形のトグルは要件#44 で廃止 ―― 帯は常時表示で、音が無いことも読めない
			ことも帯そのものが言う(押して初めて出るものではない)。
		-->
	</header>

	<!--
		キーボード操作の受け口。フォーカスをここに集めることで、Space / 矢印が
		動画を見ているときだけ効く(契約⑧)。ModelViewer の操作面と同じ扱い。

		a11y 検査は `role="application"` を対話要素と見ないので、フォーカス可能に
		することとキーを受けることの両方を咎める。キーで操作する面である以上どちらも
		要るため、この2件だけ黙らせる。
	-->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="video-pane"
		bind:this={pane}
		role="application"
		aria-label="Video player ({fileName}). Space to play/pause, ←/→ to step one frame, Shift+←/→ to step {LARGE_FRAME_STEP} frames"
		tabindex="0"
		onkeydown={onKeyDown}
		onpointerdown={() => pane?.focus()}
	>
		<div class="video-stage" bind:this={stage}>
			{#if mode === 'inline' && !failed}
				<!--
					src が変われば(別ファイル・ディスク上の変更による版数更新)プレーヤーごと
					作り直す。前のファイルの再生位置や再生中の状態を持ち越さないため。作り直しの
					たびに `loadedmetadata` から初期シークもやり直される(要件#39 契約⑤)。

					`preload` は "metadata" のまま(要件#39 契約③の裁量)。初期シークが要る
					のは先頭フレームぶんの数バイトで、`vellis-asset:` は Range 対応(要件#27)
					だからシークが必要な範囲だけを取りに行ける — "auto" にして長尺の動画を
					丸ごと先読みさせる理由がない。

					消音だけは素材ではなく利用者の設定なので、作り直しても `muted={audioMuted}` で
					新しい要素へ引き継ぐ(要件#37 追補c・要件#50 追補e(2) の AudioViewer と同じ形)。
					`toggleMute` が要素の `muted` を書き換え → `volumechange` で `audioMuted` に
					写り → 同じ値の再代入になるだけなので、往復して振動しない。

					内側の `{#key videoGeneration}` は、止まったシークの作り直し(要件#37 追補i)で
					同じ `src` のまま要素だけを替えるためのもの。作り直した要素の `loadedmetadata` は
					初期シークではなく、止まったシークの行き先へ戻す。

					リモートでは、待ちの知らせを聞き始めてから、読み取りの id を付けた URL で置く
					(webm は URL を渡さず、`player` が MediaSource をつなぐ。要件133 契約11)。
				-->
				{#if !remote || player.placed?.of === src}
					{#key src}
						{#key videoGeneration}
							<!-- svelte-ignore a11y_media_has_caption -->
							<!-- svelte-ignore a11y_click_events_have_key_events -->
							<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
							<video
								class="video"
								bind:this={video}
								src={remote ? player.placed?.src : src}
								preload="metadata"
								muted={audioMuted}
								onclick={togglePlay}
								onloadedmetadata={(event) => {
									const el = event.currentTarget;
									applyPlaybackSpeed(el, playbackSpeed);
									if (!restoreStalledSeek(el)) applyInitialSeek(el);
									onDisplayed?.();
								}}
								onplay={() => (playing = true)}
								onpause={() => (playing = false)}
								onvolumechange={(event) => (audioMuted = event.currentTarget.muted)}
								ondurationchange={(event) => {
									const value = event.currentTarget.duration;
									mediaDuration = Number.isFinite(value) ? value : 0;
								}}
								onerror={() => {
									if (!player.tookError()) loadFailed = true;
								}}
							></video>
						{/key}
					{/key}
				{/if}
				{#if player.status !== null}
					<!-- 要件133 契約12: リモートの読み取りを待っている。 -->
					<p class="media-status" role="status">{player.status}</p>
				{/if}
			{:else}
				<div class="video-placeholder">
					<p class="video-message">
						{#if player.failure !== null}
							Could not play this video ({fileName}). {player.failure}
						{:else if loadFailed}
							Could not play this video ({fileName}). The codec may be unsupported.
						{:else}
							This video format cannot be played in the app ({fileName}).
						{/if}
					</p>
					{#if player.failure !== null}
						<button type="button" class="toolbar-button" onclick={tryAgain}>Try Again</button>
					{/if}
					{#if externalPlan}
						<button type="button" class="toolbar-button" onclick={openExternally}>
							Open with Default App
						</button>
					{/if}
				</div>
			{/if}
		</div>

		{#if mode === 'inline' && !failed}
			<!--
				自作コントロールバー(契約⑤)。音量スライダー・フルスクリーン・PiP・
				AirPlay は置かない — 編集の下見に要るのは位置決めだけ。
			-->
			<div class="video-controls" bind:this={controls}>
				<!--
					The audio spectrum at the playback position (requirement #91 contract 2): between the video and the
					waveform, with its own divider above it. Hidden by View > Show Audio Spectrum = neither is in the DOM.
					The canvas spans the band's full width (the 20 Hz to 16 kHz log axis); the frequency labels sit in a row
					under it, the dB and L / R labels over it.
				-->
				{#if spectrumShown}
					<div
						class="spectrum-divider"
						class:dragging={resizingSpectrum}
						role="separator"
						aria-orientation="horizontal"
						aria-label="Resize Spectrum"
						title="Drag to resize the audio spectrum"
						onpointerdown={startSpectrumResize}
						onpointermove={moveSpectrumResize}
						onpointerup={endSpectrumResize}
						onpointercancel={endSpectrumResize}
					></div>
					<div
						class="spectrum-band"
						data-testid="audio-spectrum"
						style="height: {spectrumHeight}px"
						bind:clientWidth={spectrumWidth}
					>
						<canvas
							class="spectrum-canvas"
							bind:this={spectrumCanvas}
							style="height: {spectrumCanvasHeight}px"
							aria-label="Audio spectrum at the playback position"
						></canvas>
						{#if spectrumLoadLabel}
							<button type="button" class="waveform-load" onclick={loadWaveform}>{spectrumLoadLabel}</button>
						{:else if spectrumNote}
							<span class="spectrum-note">{spectrumNote}</span>
						{:else}
							{#each spectrumLaneLabels as label (label.text)}
								<span class="spectrum-lane-label" style="top: {label.top}px">{label.text}</span>
							{/each}
							{#each spectrumDbTicks as tick (tick.key)}
								<span class="spectrum-db-tick" style="top: {tick.top}px; transform: translateY({tick.shift}%)">{tick.text}</span>
							{/each}
							<div class="spectrum-ticks" style="height: {SPECTRUM_TICK_ROW_PX}px">
								{#each spectrumFrequencyTicks as tick (tick.text)}
									<span class="spectrum-tick" style="left: {tick.left}%; transform: translateX({tick.shift}%)">{tick.text}</span>
								{/each}
							</div>
						{/if}
					</div>
				{/if}
				<!--
					エンベロープ帯(要件#41 契約②)。シークバーと同じ器(`.video-controls`
					の内側)に同じ幅で置くので、横軸は自然に一致する。再生ヘッドは canvas
					の外の要素で、位置だけを `translateX` で動かす ―― 波形そのものは
					位置が変わるたびに描き直す必要がない。

					要件#44 で**常時表示** ―― 帯もハンドルも条件なしで置く。中身が
					まだ無い間は「解析中」の文言が入るので、無地の帯にはならない。
				-->
				<!--
					帯の上端の仕切り(要件#42)。ドラッグ専用のハンドルで、既定高へ戻す
					手段(ダブルクリック等)は設けない ―― 要件#9 の `.pane-divider` と
					同じ整理を、縦向きに写したもの。
				-->
				<div
					class="waveform-divider"
					class:dragging={resizingWaveform}
					role="separator"
					aria-orientation="horizontal"
					aria-label="Resize Waveform"
					title="Drag to resize the waveform"
					onpointerdown={startWaveformResize}
					onpointermove={moveWaveformResize}
					onpointerup={endWaveformResize}
					onpointercancel={endWaveformResize}
				></div>
				<!--
					帯の上のホイールで拡大縮小と横送り(要件#47 契約④)。キーボード操作は
					**設けない** ―― ⌘+/− は要件#36 のビューアズームと衝突し、ネイティブ
					メニューのアクセラレータは WebView へ届かない(2026-09-03 由谷決定)。
					拡大縮小の代わりの手は下のボタンの列の右の組にある波形のズームの 3 つ(要件105)。

					`wheel` と `click` はここで受ける(帯は role の無い `<div>` なので、a11y 検査の
					「対話要素でない要素のイベント」は出ない)。帯そのものがクリックでシークできる面で、左右の
					余白で押しても近い端へ跳ぶ(要件#41 追補g 契約5)。クリックの受け口を
					canvas から帯へ広げたぶん「role が無い」「キー操作が無い」は咎められるが、
					キーでのシークはシークバーと ←/→ が持つので、帯にキーの受け口は足さない(この2つだけ黙らせる)。
				-->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div
					class="video-waveform"
					style="height: {waveformHeight}px"
					onwheel={onWaveformWheel}
					onclick={onWaveformClick}
				>
					<!--
						横軸の器(要件#41 追補g 契約6)。帯の両端をつまみの可動域ぶん内側へ
						寄せ、canvas と再生ヘッドをシークバーのつまみの中心と同じ横軸に乗せる。
						幅はここで測る(`waveformWidth` =横軸の長さ)。
					-->
					<div
						class="waveform-axis"
						style="left: {WAVEFORM_AXIS_INSET_PX}px; right: {WAVEFORM_AXIS_INSET_PX}px"
						bind:clientWidth={waveformWidth}
					>
						<!--
							`bind:this` は描画 effect の生命線 ―― これが無いと canvas は
							永遠に undefined で、解析は成功しているのに帯だけが無地になる
							(2026-09-01 実機不具合)。VideoViewer.wiring.test.ts が
							`getContext('2d')` の呼び出しでこの結線を見張っている。
						-->
						<canvas
							class="waveform-canvas"
							bind:this={waveformCanvas}
							aria-label="Audio waveform (click to seek)"
						></canvas>
						<!--
							再生ヘッドは窓の中に居るときだけ(要件#47 契約⑥)。窓の外を端へ
							clamp して描くと、居ない場所にヘッドが立つ ―― 拡大中は窓の外が
							大半なので、その嘘は読み手を確実に迷わせる。文言が出ている間は出さない。
						-->
						{#if !waveformNote && waveformHeadX !== null}
							<div class="waveform-head" style="transform: translateX({waveformHeadX}px)"></div>
						{/if}
					</div>
					{#if waveformLoadLabel}
						<button type="button" class="waveform-load" onclick={loadWaveform}>{waveformLoadLabel}</button>
					{:else if waveformNote}
						<span class="waveform-note">{waveformNote}</span>
					{:else}
						<!--
							ステレオの L/R ラベル(追補d)。レーンの器は laneBoxes が
							決めるので、ラベルの縦位置も同じ値から取る(canvas の中に
							焼き込まないのは、テーマ色と文字の描画を DOM に任せるため)。
						-->
						{#each waveformLaneLabels as label (label.text)}
							<span class="waveform-lane-label" style="top: {label.y}px">{label.text}</span>
						{/each}
					{/if}
				</div>

				<!--
					シークバーは**全尺のまま据え置き**(要件#47 契約③=案B)。拡大しても
					バーの目盛りは動かず、帯だけが窓を映す ―― 両方が一緒に伸び縮みすると
					「全体のどこを見ているか」を語るものが無くなる。その役目をこの器に
					重ねた窓指標が持つ。
				-->
				<div class="video-seek-track" bind:clientWidth={seekWidth}>
					<input
						class="video-seek"
						type="range"
						min="0"
						max={barDuration}
						step="0.001"
						value={barPosition}
						disabled={barDuration <= 0}
						aria-label="Playback Position"
						oninput={onScrubInput}
						onchange={onScrubCommit}
					/>
					{#if waveformIndicator}
						<!--
							窓指標。`pointer-events: none` でつまみの操作を妨げない(契約③)。
							倍率 1 では `waveformWindowIndicator` が null =出さないので、
							枠が見えていること自体が「拡大中」の合図になる。
						-->
						<div
							class="seek-window-indicator"
							style="left: {waveformIndicator.left}px; width: {waveformIndicator.width}px"
						></div>
					{/if}
				</div>

				<!--
					ボタンの列(要件101 契約1・2)。左・中央・右の 3 つの組に分け、grid の `1fr minmax(0, auto) 1fr` で
					左の組を左端・右の組を右端・中央の組(位置の表示)を列の真ん中に置く(左右の組の幅が違っても
					真ん中は動かない)。左と右の組のボタンはアイコン(24px・再生は 26px。要件105 契約1)と、その下の
					短い文字(`.control-label`)でできていて、文字がそのままボタンの名前になる(波形のズームの 3 つだけは
					aria-label が名前)。title(名前とキー)は今のまま。
					列の幅が境より狭いと `compact` で文字を見えなくしてアイコンだけにする(契約4。2 段に折り返さない)。
				-->
				<div class="video-buttons" class:compact={controlsCompact} bind:clientWidth={buttonsWidth}>
					<div class="controls-left">
						{#if capabilities.frameStepping}
							<button
								type="button"
								class="video-button video-step"
								title="Step back {LARGE_FRAME_STEP} frames (Shift+←)"
								onclick={() => stepBy(-LARGE_FRAME_STEP)}
							>
								<Icon name="skip-back" size={24} />
								<span class="control-label">−{LARGE_FRAME_STEP} fr</span>
							</button>
							<!--
								±1 は押しっぱなしで連射する(契約④)。連射は pointerdown 起点で
								回すので、クリック時の二重発火を避けるため onclick は置かない。
							-->
							<button
								type="button"
								class="video-button video-step"
								title="Step back 1 frame (←, hold to repeat)"
								onpointerdown={() => startRepeat(-1)}
								onpointerup={stopRepeat}
								onpointerleave={stopRepeat}
								onpointercancel={stopRepeat}
							>
								<Icon name="step-back" size={24} />
								<span class="control-label">−1 fr</span>
							</button>
						{/if}

						<button
							type="button"
							class="video-button video-play"
							title={playIntended ? 'Pause (Space)' : 'Play (Space)'}
							onclick={togglePlay}
						>
							<Icon name={playIntended ? 'pause' : 'play'} size={26} />
							<span class="control-label">{playIntended ? 'Pause' : 'Play'}</span>
						</button>

						{#if capabilities.frameStepping}
							<button
								type="button"
								class="video-button video-step"
								title="Step forward 1 frame (→, hold to repeat)"
								onpointerdown={() => startRepeat(1)}
								onpointerup={stopRepeat}
								onpointerleave={stopRepeat}
								onpointercancel={stopRepeat}
							>
								<Icon name="step-fwd" size={24} />
								<span class="control-label">+1 fr</span>
							</button>
							<button
								type="button"
								class="video-button video-step"
								title="Step forward {LARGE_FRAME_STEP} frames (Shift+→)"
								onclick={() => stepBy(LARGE_FRAME_STEP)}
							>
								<Icon name="skip-fwd" size={24} />
								<span class="control-label">+{LARGE_FRAME_STEP} fr</span>
							</button>
						{/if}
					</div>

					<!--
						3表記(契約①)。カット位置の正本はフレーム番号で、時間と SMPTE は
						その換算。索引が取れなかった動画では時間だけが残る(契約⑦)。
					-->
					<div class="controls-center">
						<span class="video-readout">
							<span class="video-time">{readout.timeText}</span>
							{#if capabilities.frameReadout}
								<span class="video-frame">{readout.frameText}</span>
							{/if}
							{#if capabilities.smpteReadout && readout.smpteText}
								<span class="video-smpte">{readout.smpteText}</span>
							{/if}
						</span>
					</div>

					<!--
						右の組。波形のズーム(要件105 契約2)・区切り・再生の仕方の設定(要件100 の再生速度・消音)。
						速度のボタンは今の速度と ▾ の印で、押すと上へ 7 段のメニューを開く(バーは画面の下にあるため)。
						x1 以外は強調の色。
					-->
					<div class="controls-right">
						<!--
							波形の時間軸ズーム(要件#47 契約④・要件105 契約2)。列のほかのボタンと同じ見た目(アイコンの下に文字)で、
							区切りの線で速度・消音と分ける。キーボードは割り当てないので、**この 3 つがマウスだけで拡大縮小できる
							唯一の手**(帯の上の Option + ホイールと並ぶ)。押した指は波形の上にないので、アンカーは帯の中央 ――
							いま真ん中に見えているものが真ん中に残る。読み上げの名前は aria-label(何に効くかまで言う)。元に戻すは
							「全体を表示」の ↔ のアイコン(#995)。帯の外に置くので、押しても帯のシークは起きない。
						-->
						<div class="waveform-zoom">
							<button
								type="button"
								class="video-button waveform-zoom-button"
								title="Zoom In Waveform (×2)"
								aria-label="Zoom In Waveform"
								onclick={() => zoomWaveformBy(2)}
							>
								<Icon name="zoom-in" size={24} />
								<span class="control-label">Zoom In</span>
							</button>
							<button
								type="button"
								class="video-button waveform-zoom-button"
								title="Zoom Out Waveform (÷2)"
								aria-label="Zoom Out Waveform"
								onclick={() => zoomWaveformBy(0.5)}
							>
								<Icon name="zoom-out" size={24} />
								<span class="control-label">Zoom Out</span>
							</button>
							<button
								type="button"
								class="video-button waveform-zoom-button"
								title="Reset Waveform Zoom"
								aria-label="Reset Waveform Zoom"
								onclick={resetWaveformZoom}
							>
								<Icon name="fit" size={24} />
								<span class="control-label">Fit All</span>
							</button>
						</div>
						<span class="controls-separator" aria-hidden="true"></span>
						<div class="speed-control" bind:this={speedControl}>
							<button
								type="button"
								class="video-button speed-button"
								class:speed-changed={playbackSpeed !== DEFAULT_PLAYBACK_SPEED}
								bind:this={speedButton}
								title={PLAYBACK_SPEED_TITLE}
								aria-haspopup="menu"
								aria-expanded={speedMenuOpen}
								onclick={toggleSpeedMenu}
							>
								<span class="speed-value">{formatPlaybackSpeed(playbackSpeed)}</span>
								<Icon name="chev-d" size={12} />
								<span class="control-label">Speed</span>
							</button>
							{#if speedMenuOpen}
								<div
									class="speed-menu"
									role="menu"
									aria-label="Playback Speed"
									tabindex="-1"
									bind:this={speedMenu}
									onkeydown={(event) => handleSpeedMenuKeyDown(event, closeSpeedMenu)}
								>
									{#each PLAYBACK_SPEEDS as rate (rate)}
										<button
											type="button"
											class="speed-menu-item"
											role="menuitemradio"
											aria-checked={rate === playbackSpeed}
											tabindex="-1"
											onclick={() => chooseSpeed(rate)}
										>
											{formatPlaybackSpeed(rate)}
										</button>
									{/each}
								</div>
							{/if}
						</div>
						<button
							type="button"
							class="video-button video-mute"
							title={audioMuted ? 'Unmute' : 'Mute'}
							aria-pressed={audioMuted}
							onclick={toggleMute}
						>
							<Icon name={audioMuted ? 'volume-x' : 'volume'} size={24} />
							<span class="control-label">{audioMuted ? 'Muted' : 'Mute'}</span>
						</button>
					</div>
				</div>

				<!--
					ショートカットの一覧(要件105 契約4)。列のすぐ下の兄弟(列の中に置かない)。表は $lib/media-shortcuts が
					キーの割り当ての定数から作る。読み上げに出す(速度のキーと Option / Shift + ホイールはここにしか無い)。
					折り返さず、狭いときは右が見切れる。フレームの情報が無い動画では Frame Step の組が無い。
				-->
				<div class="media-shortcuts" role="group" aria-label="Keyboard Shortcuts">
					{#each shortcutGroups as group (group.title)}
						<div class="media-shortcuts-group">
							<span class="media-shortcuts-title">{group.title}</span>
							{#each group.rows as row (row.keys)}
								<span class="media-shortcuts-item"><kbd>{row.keys}</kbd><span>{row.action}</span></span>
							{/each}
						</div>
					{/each}
				</div>
			</div>
		{/if}
	</div>
</article>

<style>
	.video-viewer {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
		overflow: hidden;
		background-color: var(--color-bg-surface);
	}

	.video-toolbar {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
		box-sizing: border-box;
		min-height: 34px;
		padding: 4px 8px 4px 12px;
		background-color: var(--color-bg-surface);
		border-bottom: 1px solid var(--color-border);
	}

	/*
	 * 見出し行のボタン(Viewer の `.toolbar-button` と同じ= 24px・角丸 6px・縁は
	 * border-strong・ホバーは地の上に `--color-bg-hover` を重ねる。要件#56 第2段)。
	 */
	.toolbar-button,
	.waveform-load {
		height: 24px;
		box-sizing: border-box;
		padding: 0 10px;
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 500;
		line-height: 1;
		border: 1px solid var(--color-border-strong);
		border-radius: 6px;
		background-color: var(--color-bg-raised);
		color: var(--color-text-primary);
		cursor: pointer;
		white-space: nowrap;
	}

	.toolbar-button:hover,
	.waveform-load:hover {
		background-image: linear-gradient(var(--color-bg-hover), var(--color-bg-hover));
	}

	/* 開いている間は押し込んで見せる(Viewer のマーク一覧トグルと同じ扱い)。 */
	.toolbar-button.active {
		background-color: var(--color-accent-soft);
		border-color: var(--color-accent);
		color: var(--color-accent-text);
	}

	.video-name {
		flex: 1;
		min-width: 0;
		font-size: var(--text-sm);
		color: var(--color-text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/*
	 * 再生面とバーをまとめた操作単位。フォーカスリングはこの枠に出す。
	 *
	 * 映像と操作部を**ひと塊**として縦中央へ置く(要件#43 契約①。やり方は下の子の auto の余白)―― 余った高さは
	 * 塊の上下へ均等に配られ、波形帯は画面最下部ではなく映像のすぐ下に見える。
	 */
	.video-pane {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		outline-offset: -2px;
	}

	/*
	 * 塊(映像と操作部)を縦の真ん中に置く(要件#43 契約①)のは、最初と最後の子の auto の上下の余白で行う。
	 * 余りがあれば上下に等しく配られて真ん中に立ち、収まらないときは余白が 0 になって上から並ぶ ――
	 * `justify-content: center` と違い、はみ出しても上(スペクトラムの境の掴み)は切れず、切れるのは下(一覧)から
	 * (要件105)。`safe center` は WebKit での効き方を確かめていないので使わない。
	 */
	.video-pane > :first-child {
		margin-top: auto;
	}

	.video-pane > :last-child {
		margin-bottom: auto;
	}

	/*
	 * 再生面。背景はテーマの単色(要件#16 ⑤の画像と同じ考え)で、レターボックスの
	 * 帯もこの色になる。
	 *
	 * `flex: 0 1 auto`(要件#43 契約②)―― 中身の高さで立ち、pane に収まらないときだけ
	 * 縮む。`flex: 1` で pane を埋めていた頃と違い、塊が pane より低ければそのぶんが
	 * 中央寄せの余白になる。
	 */
	.video-stage {
		flex: 0 1 auto;
		min-height: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		position: relative;
		overflow: hidden;
		padding: 16px;
		background-color: var(--color-bg-base);
	}

	/*
	 * 収まらない動画だけを縮める。小さい動画は原寸のまま(引き伸ばさない)。
	 *
	 * 縮退は %高さではなく flex-shrink で表す(要件#43 契約②)―― ウインドウが低いとき
	 * 縮むのは映像だけで、操作部(固定高)は削られない。`min-height: 0` が無いと flex は
	 * 中身の最小寸法より下に縮めず、塊が pane からはみ出す。
	 */
	.video {
		flex: 0 1 auto;
		min-height: 0;
		max-width: 100%;
	}

	/* リモートの読み取りの待ち(要件133 契約12)。再生面に重ねる。 */
	.media-status {
		position: absolute;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		max-width: calc(100% - 32px);
		box-sizing: border-box;
		margin: 0;
		padding: 6px 12px;
		border: 1px solid var(--color-border);
		border-radius: 6px;
		background-color: var(--color-bg-raised);
		font-size: var(--text-sm);
		color: var(--color-text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		pointer-events: none;
	}

	.video-placeholder {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		text-align: center;
	}

	.video-message {
		margin: 0;
		font-size: var(--text-md);
		color: var(--color-text-secondary);
	}

	.video-controls {
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px 12px 10px;
		border-top: 1px solid var(--color-border);
		background-color: var(--color-bg-surface);
	}

	/*
	 * 波形帯。シークバーの直上・同じ幅(要件#41 契約②)。`color` は canvas の塗り色を
	 * テーマから拾うための置き場で、文字には使わない(描画側が getComputedStyle で読む)。
	 */
	/*
	 * 帯の上端の掴みしろ(要件#42)。見た目の線は帯の border-top が持ち、この要素は
	 * 掴みやすさのための当たり判定。掴んでいる間だけ色が付く(`.pane-divider` と同形)。
	 */
	.waveform-divider {
		flex-shrink: 0;
		height: 6px;
		margin-bottom: -2px; /* 帯の枠線をまたいで置き、線の見た目を動かさない */
		cursor: row-resize;
		background-color: transparent;
		touch-action: none; /* ドラッグがスクロールに取られないように */
	}

	.waveform-divider:hover,
	.waveform-divider.dragging {
		background-color: var(--color-border);
	}

	/* The audio spectrum band (requirement #91): the waveform band's frame and divider, its own content. */
	.spectrum-divider {
		flex-shrink: 0;
		height: 6px;
		margin-bottom: -2px;
		cursor: row-resize;
		background-color: transparent;
		touch-action: none;
	}

	.spectrum-divider:hover,
	.spectrum-divider.dragging {
		background-color: var(--color-border);
	}

	/* `color` is the curve's colour, read by the drawing (getComputedStyle), not the text's. */
	.spectrum-band {
		position: relative;
		width: 100%;
		flex-shrink: 0;
		overflow: hidden;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background-color: var(--color-bg-base);
		color: var(--color-accent);
	}

	.spectrum-canvas {
		display: block;
		width: 100%;
	}

	.spectrum-ticks {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		pointer-events: none;
	}

	.spectrum-tick,
	.spectrum-db-tick {
		position: absolute;
		font-size: 9px;
		font-family: var(--font-mono);
		line-height: 1.4;
		color: var(--color-text-muted);
		white-space: nowrap;
		pointer-events: none;
	}

	.spectrum-tick {
		bottom: 0;
	}

	.spectrum-db-tick {
		right: 3px;
	}

	.spectrum-lane-label {
		position: absolute;
		left: 3px;
		padding: 1px 3px;
		border-radius: 3px;
		font-size: 10px;
		font-family: var(--font-mono);
		font-weight: 600;
		line-height: 1.2;
		color: var(--color-text-muted);
		background-color: var(--color-bg-base);
		pointer-events: none;
	}

	.spectrum-note {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: var(--text-sm);
		color: var(--color-text-muted);
		pointer-events: none;
	}

	/* リモートの大きなファイルの波形を読むか聞くボタン(要件133 契約14)。見出し行・Try Again のボタンと同じ見た目で、帯の真ん中に置く。 */
	.waveform-load {
		position: absolute;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
	}

	.video-waveform {
		position: relative;
		width: 100%;
		flex-shrink: 0;
		overflow: hidden;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background-color: var(--color-bg-base);
		/* 波形の塗り(モックの波形= 文字の薄い色)。 */
		color: var(--color-text-muted);
		cursor: pointer; /* 左右の余白もクリックでシークできる(要件#41 追補g 契約6) */
	}

	/*
	 * 横軸の器(要件#41 追補g 契約6)。左右の位置は inline style が持つ(値は
	 * `SEEK_THUMB_INSET_PX` から出す=ここに数値を書かない)。`overflow` で切らない ――
	 * 尺ちょうどの再生ヘッドは器の右端のすぐ外の 1px に立つ(切るのは帯の側)。
	 */
	.waveform-axis {
		position: absolute;
		top: 0;
		bottom: 0;
	}

	.waveform-canvas {
		display: block;
		width: 100%;
		height: 100%;
	}

	/*
	 * 再生ヘッド。左端を基準に translateX だけで動かす(再描画を伴わない)。
	 * 器の外に置く L/R ラベルより後ろへ潜らないよう、重なり順を1段上げる。
	 */
	.waveform-head {
		position: absolute;
		top: 0;
		left: 0;
		z-index: 1;
		width: 1px;
		height: 100%;
		background-color: var(--color-accent-text);
		pointer-events: none;
	}

	/*
	 * L/R ラベル(追補d)。波形の上に小さく重ねるので、地の色を敷いて読めるようにする。
	 * クリックはラベルを素通りして帯へ届く(帯全域でシークできる=契約⑥)。
	 */
	.waveform-lane-label {
		position: absolute;
		left: 3px;
		padding: 1px 3px;
		border-radius: 3px;
		font-size: 10px;
		font-family: var(--font-mono);
		font-weight: 600;
		line-height: 1.2;
		color: var(--color-text-muted);
		background-color: var(--color-bg-base);
		pointer-events: none;
	}

	/* 縮退の理由と解析中の表示。波形の代わりに帯の中央へ出す(契約⑤)。 */
	.waveform-note {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: var(--text-sm);
		color: var(--color-text-muted);
		pointer-events: none;
	}

	/*
	 * シークバーの器(要件#47 契約③)。窓指標を重ねるための位置基準で、幅は
	 * `bind:clientWidth` で測って指標の px 座標に使う。
	 */
	.video-seek-track {
		position: relative;
		width: 100%;
	}

	.video-seek {
		display: block;
		width: 100%;
		margin: 0;
		accent-color: var(--color-accent);
		cursor: pointer;
	}

	.video-seek:disabled {
		cursor: default;
	}

	/*
	 * 窓指標(要件#47 契約③)。バーの上に薄い枠を重ねるだけで、つまみの操作は
	 * `pointer-events: none` で素通りさせる。色はテーマ変数から取る ―― 目立たせすぎると
	 * バーそのものが読めなくなり、薄すぎると拡大中かどうかが判らない。
	 */
	.seek-window-indicator {
		position: absolute;
		top: 0;
		bottom: 0;
		box-sizing: border-box;
		border: 1px solid var(--color-accent-text);
		border-radius: 3px;
		background-color: var(--color-accent-soft);
		opacity: 0.8;
		pointer-events: none;
	}

	/*
	 * ボタンの列(要件101 契約1)。3 つの組を grid の `1fr minmax(0, auto) 1fr` に置く ―― 左右の列は同じ幅を分け合う
	 * ので、左の組(5 つ)と右の組(ズーム 3 つ・区切り・速度・消音。要件105 で左の組より広い)の幅が違っても
	 * 中央の組は列の真ん中に立つ。下の余白はボタンの下に垂らす文字(`.control-label`。12px × 行の高さ 1.2 を
	 * ボタンの 1px 下から)の置き場で、文字を見えなくする狭い幅(`.compact`)では要らない。
	 * 1 行のまま(組の中も折り返さない)。境の幅の見積もりは src/lib/media-controls.ts。
	 * 中央の列の下限は 0(`minmax(0, auto)`): 3 組が収まらないほど狭いときは、押す物の無い中央の組(位置の表示)が
	 * 先に縮んで右が切れ、左右の組のボタンは列の外へ出ない(要件105 AC-105-8)。収まる幅では中央の列は中身の幅で、
	 * 左右の列が残りを等分するので、中央の組は前と同じく列の真ん中に立つ。
	 */
	.video-buttons {
		display: grid;
		grid-template-columns: 1fr minmax(0, auto) 1fr;
		align-items: center;
		column-gap: 16px;
		padding-bottom: 18px;
	}

	.video-buttons.compact {
		padding-bottom: 0;
	}

	.controls-left,
	.controls-right,
	.waveform-zoom {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		gap: 4px;
	}

	.controls-left {
		justify-content: flex-start;
	}

	/*
	 * 中央の組は列の中央の列いっぱい(= 中身の幅)。狭くて列が中身より細いときは、縮んで中を隠す
	 * (位置の表示の枠は overflow: hidden なので枠ごと縮み、数字は左から見えて右が切れる。折り返さない)。
	 */
	.controls-center {
		display: flex;
		min-width: 0;
		overflow: hidden;
	}

	.controls-right {
		justify-content: flex-end;
	}

	/*
	 * 左と右の組のボタン(要件101 契約2・要件105 契約1)。枠なしで、アイコンと文字は `--color-text-secondary`。
	 * 文字はボタンの下へ垂らす(絶対配置)ので、ボタンの箱はアイコンの大きさのまま ―― 丸い再生のボタンと
	 * 高さ(44px)をそろえ、アイコンの中心も文字の並びも 1 本の線に乗る。ホバーは `--color-bg-hover` を敷く。
	 */
	.video-button {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 48px;
		height: 44px;
		box-sizing: border-box;
		padding: 0 4px;
		font: inherit;
		border: 0;
		border-radius: 6px;
		background-color: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
	}

	.video-button:hover {
		background-color: var(--color-bg-hover);
	}

	/* ボタンの下の短い文字(=ボタンの名前)。 */
	.control-label {
		position: absolute;
		top: calc(100% + 1px);
		left: 50%;
		transform: translateX(-50%);
		font-size: var(--text-sm);
		font-weight: 500;
		line-height: 1.2;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	/*
	 * 狭いとき(契約4): 文字は見えなくするだけ(visually-hidden)。`display: none` にすると名前が消える。
	 * ボタンはアイコンの幅まで詰める。
	 */
	.video-buttons.compact .control-label {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}

	/*
	 * ボタンは文字の幅をやめてアイコン(24px)の幅まで詰める。波形のズームの 3 つ(広いときは 68px)も
	 * ほかのボタンと同じ幅になる。丸い再生のボタンは 44px のまま。
	 */
	.video-buttons.compact .video-button:not(.video-play) {
		min-width: 36px;
	}

	/* 再生は丸い大きなボタン(アクセントの地)。文字は列のほかの文字と同じ色で下に垂らす。 */
	.video-play {
		width: 44px;
		min-width: 44px;
		padding: 0;
		border-radius: 50%;
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.video-play:hover {
		background-color: var(--color-accent);
		filter: brightness(1.1);
	}

	.video-play .control-label {
		color: var(--color-text-secondary);
	}

	/*
	 * 再生速度(要件100 契約2)。ボタンは今の速度の文字と ▾ の印。メニューはボタンの上に開く重なりの 1 段
	 * (ContextMenu と同じ `--color-bg-raised` + `--shadow-2` + `--radius-md`)。
	 */
	.speed-control {
		position: relative;
		display: flex;
	}

	.speed-button {
		gap: 2px;
	}

	.speed-value {
		font-size: var(--text-sm);
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	/* x1 以外は強調の色(契約2・AC-100-3)。`.video-button` の色に勝つよう 2 つの class で書く。 */
	.video-button.speed-changed {
		color: var(--color-accent);
	}

	.speed-menu {
		position: absolute;
		right: 0;
		bottom: calc(100% + 4px);
		z-index: 10;
		display: flex;
		flex-direction: column;
		min-width: 88px;
		padding: 5px;
		border-radius: var(--radius-md);
		background-color: var(--color-bg-raised);
		box-shadow: var(--shadow-2);
		outline: none;
	}

	.speed-menu-item {
		display: flex;
		align-items: center;
		box-sizing: border-box;
		width: 100%;
		height: 26px;
		padding: 0 8px 0 22px;
		position: relative;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-primary);
		font: inherit;
		font-size: var(--text-md);
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
		text-align: left;
		white-space: nowrap;
		cursor: pointer;
	}

	.speed-menu-item:hover {
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.speed-menu-item:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	/* 今の速度の印。 */
	.speed-menu-item[aria-checked='true']::before {
		content: '✓';
		position: absolute;
		left: 7px;
	}

	/* 消音中は押し込んだ見た目(見出し行のトグルと同じ)。 */
	.video-mute[aria-pressed='true'] {
		background-color: var(--color-accent-soft);
		color: var(--color-accent-text);
	}

	/*
	 * 波形のズームの 3 つ(要件105 契約2)。右の組の中の流れに置き、ボタンは列のほかのボタンと同じ
	 * `.video-button`。箱は下の文字(Zoom In・Zoom Out・Fit All)の幅に合わせて広げ、隣の文字とくっつかない
	 * ようにする(文字 12px で「Zoom Out」が 55px 前後。68px の箱 + 間 4px で、隣の文字の箱の間は 20px 前後)。
	 * 狭いとき(`.compact`)は文字を隠すので広げず、ほかのボタンと同じ幅に詰まる。器 `.waveform-zoom` の並べ方は
	 * 左右の組と同じ規則(`.controls-left, .controls-right`)。
	 */
	.video-buttons:not(.compact) .waveform-zoom-button {
		min-width: 68px;
	}

	/* ズームと速度の間の区切りの線(読み上げに出さない飾り)。狭いときも残す。 */
	.controls-separator {
		flex: none;
		width: 1px;
		height: 32px;
		margin: 0 6px;
		background-color: var(--color-border);
	}

	/*
	 * ショートカットの一覧(要件105 契約4・見本 D)。列のすぐ下に、機能でまとめた組を左から横に並べ、組の中は
	 * 題の下に各行を縦に積む。題と行は 2 行に割れず(nowrap)、組は縮まないので、狭いときは右が見切れる
	 * (高さは広いときと同じ)。色はトークンだけ。
	 */
	.media-shortcuts {
		flex: none;
		display: flex;
		align-items: flex-start;
		gap: 32px;
		padding-top: 8px;
		border-top: 1px solid var(--color-border);
		font-size: var(--text-xs);
		line-height: 1.4;
		color: var(--color-text-secondary);
		white-space: nowrap;
		overflow: hidden;
	}

	.media-shortcuts-group {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.media-shortcuts-title {
		font-weight: 600;
		letter-spacing: 0.02em;
		color: var(--color-text-primary);
	}

	.media-shortcuts-item {
		display: flex;
		align-items: baseline;
		gap: 6px;
	}

	.media-shortcuts kbd {
		padding: 0 5px;
		border-radius: var(--radius-sm);
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
		font-family: inherit;
		line-height: 1.6;
	}

	/*
	 * 3表記。等幅の数字で桁を固定する — 再生中に数字の幅が変わると、読み取る前に
	 * 表示が動いて位置が判らなくなる。見た目はモックの時刻の枠(`.tcs`= 縁で区切った 3 枠)。
	 */
	.video-readout {
		display: flex;
		align-items: stretch;
		border: 1px solid var(--color-border);
		border-radius: 7px;
		overflow: hidden;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
		font-family: var(--font-mono);
		color: var(--color-text-secondary);
	}

	.video-readout > span {
		padding: 4px 10px;
		white-space: nowrap;
	}

	.video-readout > span + span {
		border-left: 1px solid var(--color-border);
	}

	/* 正本はフレーム番号(契約①)。3つのうちここだけを強く出す。 */
	.video-frame {
		color: var(--color-text-primary);
	}
</style>
