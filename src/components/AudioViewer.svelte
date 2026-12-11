<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import Icon from './Icon.svelte';
	import {
		DEFAULT_AUDIO_WAVEFORM_HEIGHT,
		audioAxisDuration,
		audioViewMode,
		audioWaveformNote,
		durationMismatch,
		loadAudioWaveformHeight,
		saveAudioWaveformHeight,
	} from '$lib/audio-viewing';
	import { formatMilliTime } from '$lib/video-frame';
	import {
		WAVEFORM_BUCKETS,
		analyzeWavWaveform,
		analyzeWaveform,
		decodeWaveformAudio,
		extractWaveformAudio,
		laneBoxes,
		peakRects,
		type WaveformPeaks,
		type WaveformResult,
	} from '$lib/audio-waveform';
	import { clampWaveformHeight, dragWaveformHeight } from '$lib/waveform-resize';
	import { observeAppearance } from '$lib/theme';
	import { mediaControlsCompact } from '$lib/media-controls';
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
		onDisplayed,
	}: {
		/** 表示中のファイルの絶対 URI(file: / ssh:)。再生可否の判定と表示名に使う。 */
		uri: string;
		/**
		 * `<audio>` に載せる `vellis-asset:` URI(`renderForDisplay` が組み立て、
		 * 変更のたび版数が付く=要件#22 の機構)。プレースホルダのときは使わない。
		 */
		src: string;
		/**
		 * 音声を表示できた(`<audio>` の `loadedmetadata`)ときと、ssh のプレースホルダを出した
		 * ときに呼ぶ(要件#64 追補f 契約3・改訂 f-2)。読み込みの失敗(エラーの表示)では
		 * 呼ばない。1 回開くごとに 1 回へ絞るのはページの側。
		 */
		onDisplayed?: () => void;
	} = $props();

	/** ←/→ の秒送り(契約⑩)。音声にフレームは無いのでコマ送りを秒送りへ置き換える。 */
	const COARSE_STEP_SECONDS = 5;
	/** Shift 併用の細かい秒送り(契約⑩)。 */
	const FINE_STEP_SECONDS = 1;
	/**
	 * 横軸の器の左右の位置(px・要件#41 追補g 契約2)。器は帯の枠線の内側に置くので、
	 * つまみの中心までの距離から枠線(1px)のぶんを引く ―― 枠線の太さを変えるときは
	 * この 1 も変える。
	 */
	const WAVEFORM_AXIS_INSET_PX = SEEK_THUMB_INSET_PX - 1;

	let fileName = $derived(uri.slice(uri.lastIndexOf('/') + 1));
	let mode = $derived(audioViewMode(uri));

	let audio: HTMLAudioElement | undefined = $state();
	let pane: HTMLDivElement | undefined = $state();
	/** 中央寄せされる塊の実体。高さドラッグの自由余白を測るためだけに持つ。 */
	let stage: HTMLDivElement | undefined = $state();
	let controls: HTMLDivElement | undefined = $state();
	let waveformCanvas: HTMLCanvasElement | undefined = $state();

	// 再生の開始に失敗した(ファイル消滅・デコード不能)。無音のまま何も起きないより、
	// 再生できないことを文字で返す(VideoViewer の loadFailed と同じ整理)。
	let loadFailed = $state(false);
	let playing = $state(false);
	let audioMuted = $state(false);
	/**
	 * 再生速度(要件100)。消音と同じく素材ではなく利用者の設定なので、読み込み直し(`{#key src}` の
	 * 作り直し)でも保つ。別のファイル(`uri` が変わる)では x1 に戻す(契約5)。
	 * 部品が持つだけで、どこにも保存しない。
	 */
	let playbackSpeed = $state(DEFAULT_PLAYBACK_SPEED);
	let speedMenuOpen = $state(false);
	let speedControl: HTMLDivElement | undefined = $state();
	let speedButton: HTMLButtonElement | undefined = $state();
	let speedMenu: HTMLDivElement | undefined = $state();
	/** 表示の基準になる再生位置(秒)。rAF と `seeked` が書き込む(契約④)。 */
	let position = $state(0);
	/** `<audio>` が申告した総尺(秒)。undefined =まだ何も申告が無い。 */
	let mediaDuration = $state<number | undefined>(undefined);
	/** シークバーを掴んでいる間の位置(秒)。null =掴んでいない。 */
	let scrubbing = $state<number | null>(null);

	/** 解析結果。null =まだ解析していない(src が変わった直後・解析中)。 */
	let waveform = $state<WaveformResult | null>(null);
	let waveformAnalyzing = $state(false);
	/**
	 * どの `src` の波形を持っているか。版数付きの `src` が鍵なので、同じファイルを
	 * 聴いている間の解析は1回きり・ディスク上の実体が差し替われば作り直しになる。
	 * `$state` にしないのは、これが表示ではなく「済んだかどうか」の控えだから
	 * (解析の起動条件に自分が入ると回り続ける)。
	 */
	let analyzedSrc: string | null = null;
	/**
	 * 横軸の器の実幅(px・要件#41 追補g 契約3)。帯はシークバーと同じ幅で、器はその両端を
	 * つまみの可動域ぶん内側へ寄せたもの ―― これが横軸の長さになる。
	 */
	let waveformWidth = $state(0);
	/** シークバーの器の実幅(px)。窓指標の left/width をここへ写す。 */
	let seekWidth = $state(0);
	/**
	 * ボタンの列の実幅(px・要件101 契約4)。境より狭いと列に `compact` を付け、ボタンの下の文字を
	 * 見えなくしてアイコンだけにする(名前は変わらない・2 段に折り返さない)。0 =まだ測れていない。
	 */
	let buttonsWidth = $state(0);
	let controlsCompact = $derived(mediaControlsCompact(buttonsWidth));
	/** 波形の時間軸の倍率(要件#47 契約①②)。1 =全尺が帯幅に収まる状態。 */
	let waveformZoom = $state(1);
	/** 窓の開始時刻(秒)。倍率 1 のときは常に 0。 */
	let waveformWindowStart = $state(0);
	/**
	 * 波形帯の高さ(px・契約⑪)。既定 240px ―― 映像領域が無いぶんペインの縦を帯に回す。
	 * 初期値は既定高で、onMount で音声側の保存値(動画とは別キー)に差し替わる。
	 */
	let waveformHeight = $state(DEFAULT_AUDIO_WAVEFORM_HEIGHT);
	/** 帯の上端ハンドルを掴んでいるか。掴んでいる間だけ仕切りに色が付く。 */
	let resizingWaveform = $state(false);
	/** ドラッグ開始時のキャプチャ(要件#43 契約④と同形)。 */
	let dragStart: { height: number; y: number; freeSpace: number } | null = null;

	// --- The audio spectrum band (requirement #91; the same band as VideoViewer's) -------------------
	/** View ▸ Show Audio Spectrum (app-wide, contract 11). Hidden = no divider, no band, no analysis. */
	let spectrumShown = $state(currentSpectrumShown());
	/** The 32 kHz audio of this `src`. null = not analysed yet (just opened, analysing, or hidden). */
	let spectrumSource = $state<SpectrumSource | null>(null);
	let spectrumAnalyzing = $state(false);
	/** Which `src` the spectrum's audio belongs to. Not drawn, so not `$state`. */
	let spectrumAnalyzedSrc: string | null = null;
	let spectrumCanvas: HTMLCanvasElement | undefined = $state();
	/** The band's inner width = the 20 Hz…16 kHz axis. */
	let spectrumWidth = $state(0);
	/** The band height (contract 2): one key for both viewers. Replaced by the saved value on mount. */
	let spectrumHeight = $state(DEFAULT_SPECTRUM_HEIGHT);
	let resizingSpectrum = $state(false);
	let spectrumDragStart: { height: number; y: number; freeSpace: number } | null = null;
	/** One peak-hold line per lane (contract 6). Reset by a seek; not drawn state. */
	let peakHolds: PeakHold[] = [];
	/** The same words as this viewer's waveform band (contract 10). */
	let spectrumNote = $derived(spectrumBandNote(spectrumSource, spectrumAnalyzing, audioWaveformNote));
	let spectrumCanvasHeight = $derived(Math.max(0, spectrumHeight - SPECTRUM_TICK_ROW_PX));
	let spectrumLaneTotal = $derived(spectrumLaneCount(spectrumSource));
	/** The lanes at the playback position (contract 7). */
	let spectrumDbLanes = $derived(
		spectrumShown && spectrumSource?.state === 'ready' ? spectrumLanes(spectrumSource, position) : null,
	);
	let spectrumLaneLabels = $derived(spectrumLaneLabelMarks(spectrumLaneTotal, spectrumCanvasHeight));
	let spectrumDbTicks = $derived(spectrumDbTickMarks(spectrumLaneTotal, spectrumCanvasHeight));
	const spectrumFrequencyTicks = spectrumFrequencyTickMarks();

	/**
	 * 横軸の尺(契約④(b))。第2引数が解析尺 ―― `<audio>` が尺を言えない(NaN/Infinity)
	 * ときの受け皿になる。判断そのものは純関数 `audioAxisDuration` の持ち場。
	 */
	let barDuration = $derived(
		audioAxisDuration(
			mediaDuration,
			waveform?.state === 'ready' ? (waveform.durationSeconds ?? null) : null,
		),
	);
	let barPosition = $derived(scrubbing ?? position);

	/** いま帯が映している窓の実尺(秒・要件#47 契約②)。倍率 1 なら全尺そのもの。 */
	let waveformSeconds = $derived(waveformWindowSeconds(waveformZoom, barDuration));
	/**
	 * いま帯に描くレーンの包絡(`windowLanes`)。解析中と縮退のときは null =帯を消す。
	 * 依存は波形の結果・倍率・窓の始まり・窓の秒数だけ(要件#50 追補f)―― 描画の effect の
	 * 中で計算すると、帯の高さや幅が変わるたびに保持している標本を全部舐め直し、2 時間級の
	 * 素材を拡大して高さをドラッグするとカクつく。
	 */
	let waveformLanes = $derived(
		waveform?.state === 'ready'
			? windowLanes(waveform, waveformZoom, waveformWindowStart, waveformSeconds)
			: null,
	);
	/** この素材で許される窓の下限(秒)。生標本を捨てた素材では粗レベルの刻みが底になる。 */
	let waveformMinWindow = $derived(
		waveformMinWindowSeconds(
			waveform?.state === 'ready' && !waveform.samples,
			waveform?.state === 'ready' ? (waveform.sampleRate ?? 0) : 0,
		),
	);
	/** 再生ヘッドの x、または null =窓の外(要件#47 契約⑥=居ない場所には描かない)。 */
	let waveformHeadX = $derived(
		waveformZoomHeadX(barPosition, waveformWindowStart, waveformSeconds, waveformWidth),
	);
	/**
	 * シークバーへ重ねる窓指標(要件#47 契約③)。倍率 1 では null =出さない。
	 * 枠はつまみの可動域に乗せる(要件#41 追補g 契約4)。
	 */
	let waveformIndicator = $derived(
		seekThumbWindowIndicator(waveformWindowStart, waveformSeconds, barDuration, seekWidth),
	);
	/** 帯に出す文言(解析中・縮退の理由)。null のときだけ波形そのものを出す(契約⑫)。 */
	let waveformNote = $derived(audioWaveformNote(waveform, waveformAnalyzing));
	/**
	 * ステレオのときだけ出す L/R ラベル(契約⑥)。縦位置はレーンの器と同じ値から取る。
	 * 1段(mono・縮退)では出さない ―― 段が1つならラベルは何も足さない。
	 */
	let waveformLaneLabels = $derived(
		waveform?.state === 'ready' && waveform.lanes.length === 2
			? laneBoxes(2, waveformHeight).map((box, index) => ({
					text: index === 0 ? 'L' : 'R',
					y: box.y,
				}))
			: [],
	);

	// 読み込み直しのたびに再生状態と波形と窓を捨てる。+page.svelte は AudioViewer を
	// `{#key}` で囲まないので同じインスタンスがファイル間で使い回される ―― 落とさないと、
	// 一度の読込失敗で再生できるファイルまでプレースホルダのままになり、再生中に別の
	// ファイルを開くと「再生中」の表示だけが残る。消音は素材ではなく人の設定なので残す。
	// 波形と窓も別物(窓は特定の素材の中の位置)なので捨てる。
	$effect(() => {
		void src;
		loadFailed = false;
		playing = false;
		position = 0;
		mediaDuration = undefined;
		scrubbing = null;
		waveform = null;
		waveformAnalyzing = false;
		analyzedSrc = null;
		waveformZoom = 1;
		waveformWindowStart = 0;
		spectrumSource = null;
		spectrumAnalyzing = false;
		spectrumAnalyzedSrc = null;
		peakHolds = [];
	});

	// 設計どおりのプレースホルダ(ssh)も、出した時点で「表示できた」に入れる(要件#64 追補f
	// 改訂 f-2)。追うのは uri だけ=その URI で作られた・URI が変わった時点で呼ぶ(同じ
	// インスタンスが使い回されるので、URI の変化でまた呼ぶ)。`loadFailed` は読まないので、
	// 読み込みの失敗(エラーの表示)の枝とは混ざらない。callback は追わない ―― 呼んだ先
	// (ページ)の状態まで、この effect の依存に入れないため。
	$effect(() => {
		void uri;
		if (mode === 'remote') untrack(() => onDisplayed?.());
	});

	/**
	 * 波形の解析(契約⑤)。走るのは**この `src` をまだ解析していないとき**で、開閉の
	 * 条件は無い ―― 帯は常時表示なので、開いた時点が解析の起点になる。
	 *
	 * 追跡するのは `src` と表示形態の2つだけ。尺や `<audio>` の状態まで追うと、解析中に
	 * 尺が判った瞬間に effect が再実行され、自分が始めた解析を巻き添えで打ち切ってしまう
	 * (要件#41 実装備考の整理)。音声トラックの有無は `<audio>` からは判らないので
	 * `null`(=判らない)を渡し、判断は経路側に委ねる。
	 */
	$effect(() => {
		const key = src;
		const inline = mode === 'inline';
		if (!inline || analyzedSrc === key) return;

		const target = untrack(() => uri);
		analyzedSrc = key;
		waveform = null;
		waveformAnalyzing = true;

		let settled = false;
		let cancelled = false;

		void (async () => {
			const seconds = untrack(() => (barDuration > 0 ? barDuration : null));
			const result = await analyzeWaveform(target, {
				durationSeconds: seconds,
				hasAudioTrack: null,
				decode: decodeWaveformAudio,
				extract: extractWaveformAudio,
				// wav の専用経路(契約⑯)。無圧縮の 2時間ファイルは WebView に載せられない
				// ので、Rust が 8kHz の包絡まで落としたものを受け取る。
				analyzeWav: analyzeWavWaveform,
			});
			settled = true;
			if (cancelled) return;
			waveform = result;
			waveformAnalyzing = false;
		})();

		return () => {
			cancelled = true;
			// 結果が届く前に打ち切られたぶんは控えを戻す(次の実行がやり直せるように)。
			// `waveformAnalyzing` は降ろさない ―― 降ろすと「結果なし・解析中でもない」
			// 宙ぶらりんの帯が残り得る。
			if (!settled) analyzedSrc = null;
		};
	});

	/**
	 * The spectrum's audio (requirement #91 contract 1 / 3 / 10): the waveform's routes, decoded at 32 kHz; wav comes
	 * from the Rust extraction command as a 32 kHz WAV (never fetched). Runs only while the band is shown.
	 */
	$effect(() => {
		const key = src;
		const inline = mode === 'inline';
		const wanted = spectrumShown;
		if (!inline || !wanted || spectrumAnalyzedSrc === key) return;

		const target = untrack(() => uri);
		spectrumAnalyzedSrc = key;
		spectrumSource = null;
		spectrumAnalyzing = true;
		peakHolds = [];

		let settled = false;
		let cancelled = false;

		void (async () => {
			const seconds = untrack(() => (barDuration > 0 ? barDuration : null));
			const result = await analyzeSpectrumSource(target, {
				durationSeconds: seconds,
				hasAudioTrack: null,
				decode: decodeSpectrumAudio,
				extract: extractWaveformAudio,
				loadWav: extractWaveformAudio,
			});
			settled = true;
			if (cancelled) return;
			spectrumSource = result;
			spectrumAnalyzing = false;
		})();

		return () => {
			cancelled = true;
			if (!settled) spectrumAnalyzedSrc = null;
		};
	});

	/** The spectrum at the playback position (contract 6 / 7), its peak-hold lines and the canvas. */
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

	/** A seek (the bar, the waveform, ← / →) forgets the held peaks (contract 6). */
	$effect(() => {
		const el = audio;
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

	// The setting (shown / hidden) and the report to Rust that this window shows audio (contract 11);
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
	 * 食い違いを記録済みの `src`。$state にしないのは、これが表示ではなく「言ったか
	 * どうか」の控えだから(同じ食い違いを再描画のたびに吐かない)。
	 */
	let mismatchLoggedSrc: string | null = null;

	/**
	 * 要素の申告尺と解析尺の食い違いを記録する(契約④(b))。
	 *
	 * **軸は動かさない** ―― 表示はあくまで要素側のタイムラインに乗せたまま、事実だけを
	 * 開発者コンソールへ残す。VBR の mp3 で数百ミリ秒ずれるのは正常で、大きく食い違う
	 * ときだけが調べる価値のある事象になる。
	 */
	$effect(() => {
		const key = src;
		const media = mediaDuration;
		const analyzed = waveform?.state === 'ready' ? (waveform.durationSeconds ?? null) : null;
		if (!durationMismatch(media, analyzed)) return;
		if (mismatchLoggedSrc === key) return;
		mismatchLoggedSrc = key;
		console.warn(
			`Media duration (${media} s) and analyzed duration (${analyzed} s) disagree: ${fileName}`,
		);
	});

	/**
	 * 帯の描画(契約⑥⑦)。波形・幅・高さ・倍率・窓が変わったときだけ描き直す ――
	 * 再生ヘッドは別の要素なので、毎フレーム canvas を描き直す必要がない。
	 *
	 * 高さと倍率は**この effect の本体で読んで引数で渡す**。`drawWaveform` の中で
	 * モジュールスコープの値を読む形にすると Svelte の依存追跡から漏れ、変えても
	 * canvas が古いまま残る。解析尺と横軸の尺(要件#47 追補b)も同じ理由でここで読む
	 * ―― 等倍の山の割り付け幅がこの2つで決まる。窓の包絡は `waveformLanes` を読む
	 * (集め直しは倍率と窓が変わったときだけ=高さのドラッグでは走らない・要件#50 追補f)。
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
		// 解析中と縮退のときは `waveformLanes` が null =消す ―― 前のファイルの波形が
		// 残ったまま「解析中」と出ていたら、どちらの音を見ているのか判らない。
		drawWaveform(canvas, waveformLanes, width, height, laneWidth);
	});

	/**
	 * 見え方(テーマ・モード・OS の外観)が変わった回数(要件#56 契約 7 第2段 (e))。canvas の
	 * 中身はトークンの変化に自動では追従しないので、描画の effect がこれを読み、増えるたびに
	 * `drawWaveform` が今の色を引き直す。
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

	// 保存値の復元と、ウインドウ高の変化への追従(契約⑪)。clamp をモジュールの
	// トップで呼ばないのは、SSR / テストで window が居ないため。
	onMount(() => {
		waveformHeight = loadAudioWaveformHeight(window.innerHeight);
		const handleWindowResize = () => {
			// ウインドウが縮んだときは上限に収め直す。保存はしない ―― 保存値は
			// ユーザーが選んだ高さであって、ウインドウ都合の縮小ではない。
			waveformHeight = clampWaveformHeight(waveformHeight, window.innerHeight);
		};
		window.addEventListener('resize', handleWindowResize);
		return () => window.removeEventListener('resize', handleWindowResize);
	});

	/**
	 * いま描くべきレーンの包絡(要件#47 契約⑦⑨)。
	 *
	 * 等倍のときは解析済みの `lanes` をそのまま返す ―― 再バケット化を通しても同じ絵に
	 * なるが、通さないほうが速い。拡大時は生標本から窓を切り直し、生標本を持たない素材
	 * (保持上限超過)は粗レベルから作る(包絡はやや太るが、山を実際より小さく見せない
	 * 向きの誤差)。材料がどちらも無ければ等倍の絵へ倒す(fail-open)。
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
	 * エンベロープ帯を描く(契約⑥)。レーンの縦の器は `laneBoxes`・その中の矩形は
	 * `peakRects` が決め、ここは器の高さで矩形を作って `y` だけずらして塗る。
	 *
	 * 色はテーマ変数を CSS 側で canvas に載せ、その計算値を読む ―― canvas の中身は
	 * テーマの切り替えに自動では追従しないので、描き直しのたびに現在の色を引き直す。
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
				// 中央線として 1px 残す ―― 「音が無い区間」も形の一部。
				ctx.fillRect(rect.x, box.y + rect.y, Math.max(rect.w, 1), Math.max(rect.h, 1));
			}
			// L と R が地続きに見えると、上下どちらの山を見ているのか判らなくなる。
			if (i > 0) {
				ctx.fillStyle = dividerColor;
				ctx.fillRect(0, box.y, width, 1);
			}
		}
	}

	/** 倍率を変える(要件#47 契約④)。判定は `zoomWaveformAtAnchor` が全部持つ。 */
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

	/** ×2 / ÷2 ボタン。押した指はボタンの上にあるので、アンカーは帯の中央。 */
	function zoomWaveformBy(factor: number): void {
		applyWaveformZoom(waveformZoom * factor, waveformWidth / 2);
	}

	function resetWaveformZoom(): void {
		applyWaveformZoom(1, waveformWidth / 2);
	}

	/**
	 * 帯の右上のズームの器(要件101 契約3)で、クリック・ホイールを帯へ上げない。帯は click でシークし
	 * wheel で拡大縮小するので、上げるとボタンを押しただけで位置が跳ぶ。pointerdown は止めない(帯は受けず、
	 * 止めると window の「外側を押したら閉じる」や枠へのフォーカスに届かなくなる)。
	 */
	function keepInWaveformZoom(event: Event): void {
		event.stopPropagation();
	}

	/**
	 * 帯の上のホイール(要件#47 契約④)。
	 *
	 * - **Option+ホイール** = 倍率(アンカーはポインタの x ―― 摘まんだところが動かない)
	 * - **ctrl+ホイール** = 何もしない(`preventDefault` もせず macOS の画面拡大に譲る)
	 * - **Shift+ホイール / 横成分** = 窓の横送り
	 *
	 * アンカーの x は帯ではなく canvas(=横軸)の左端から測る(要件#41 追補g 契約3)。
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

		// Shift+ホイールは環境によって横成分に載る場合と縦成分のままの場合がある。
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
	 * 再生位置に窓を追従させる(要件#47 契約⑥)。窓の中に居る間は動かさない ――
	 * 毎フレーム窓が流れると波形の形が読めない。外へ出た瞬間だけ送る。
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
	 * 波形クリックでシーク(契約⑧)。窓と倍率を通して x を時刻へ直し、`currentTime` へ
	 * 直行する ―― **フレーム索引(要件#37)の吸着は通さない**。音声にフレームという
	 * 単位は存在せず、吸着先が無いものへ寄せる意味がない。
	 *
	 * 受け口は帯全体で、x と幅は canvas(=横軸)の rect から取る(要件#41 追補g 契約5・6)。
	 * 左右の余白で押すと x が横軸の外に出て、`windowXToTime` の clamp が窓の端へ寄せる
	 * (等倍なら先頭/末尾)。
	 */
	function onWaveformClick(event: MouseEvent): void {
		const el = audio;
		const canvas = waveformCanvas;
		if (!el || !canvas || barDuration <= 0) return;

		const bounds = canvas.getBoundingClientRect();
		const next = windowXToTime(
			event.clientX - bounds.left,
			bounds.width,
			waveformWindowStart,
			waveformSeconds,
		);
		el.currentTime = next;
		// 停止中は rAF が回らないので、跳んだ位置を自分で表示へ返す。
		position = next;
		// クリックで窓の外へ跳んだときも窓が付いていく(追従規則は前後どちらも同じ)。
		followWaveform(next);
	}

	/**
	 * 帯の上端ハンドルのドラッグ(契約⑪)。作法は要件#42 の動画側と同じで、ポインタを
	 * 捕捉して window への購読を持たずに済ませる。範囲の規則は `waveform-resize.ts` の
	 * 純関数を流用し、既定値と保存キーだけが音声側の持ち物になる。
	 */
	function startWaveformResize(event: PointerEvent): void {
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		// 塊(stage + controls)が pane に対して余らせている高さ=帯を伸ばせる余地。
		const block = (stage?.offsetHeight ?? 0) + (controls?.offsetHeight ?? 0);
		const freeSpace = Math.max(0, (pane?.clientHeight ?? 0) - block);
		dragStart = { height: waveformHeight, y: event.clientY, freeSpace };
		resizingWaveform = true;
		event.preventDefault(); // ドラッグ中のテキスト選択を抑止
	}

	function moveWaveformResize(event: PointerEvent): void {
		const start = dragStart;
		if (!resizingWaveform || !start) return;
		// d = 上向きの移動量。開始時キャプチャからの差分だけを渡す。
		const d = start.y - event.clientY;
		waveformHeight = dragWaveformHeight(start.height, d, start.freeSpace, window.innerHeight);
	}

	function endWaveformResize(event: PointerEvent): void {
		if (!resizingWaveform) return;
		resizingWaveform = false;
		dragStart = null;
		const handle = event.currentTarget as HTMLElement;
		if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
		// 保存はドラッグ確定時のみ(途中経過を保存値にしない)。
		saveAudioWaveformHeight(waveformHeight);
	}

	/**
	 * 再生ヘッドの駆動(契約④)。
	 *
	 * `requestVideoFrameCallback` は `HTMLAudioElement` に無いので、再生中は
	 * `requestAnimationFrame` で `currentTime` を読む。`timeupdate` は毎秒4回程度しか
	 * 鳴らず、波形の上を滑るヘッドとしてはカクつく。停止中は回さない(`seeked` の一発で足りる)。
	 */
	$effect(() => {
		const el = audio;
		if (!el || !playing) return;

		let cancelled = false;
		let handle = 0;
		const tick = () => {
			if (cancelled) return;
			position = el.currentTime;
			// 拡大中に再生が窓の外へ出たら窓を送る(要件#47 契約⑥)。
			followWaveform(position);
			handle = requestAnimationFrame(tick);
		};
		handle = requestAnimationFrame(tick);

		return () => {
			cancelled = true;
			cancelAnimationFrame(handle);
		};
	});

	function togglePlay(): void {
		const el = audio;
		if (!el) return;
		if (el.paused) {
			void el.play().catch((err) => console.warn(`play failed for ${uri}:`, err));
		} else {
			el.pause();
		}
	}

	function toggleMute(): void {
		const el = audio;
		if (!el) return;
		el.muted = !el.muted;
	}

	// 再生速度(要件100 契約4・5)。要素ができた時・作り直された時(`{#key src}`)と、速度を変えた時に
	// 当てる。読み込みで既定へ戻る分は `loadedmetadata` で当て直す。
	$effect(() => {
		const el = audio;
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

	/** `delta` 秒ぶん送る/戻す(契約⑩)。尺が判っていればその内側へ収める。 */
	function seekBy(delta: number): void {
		const el = audio;
		if (!el) return;
		const limit = barDuration > 0 ? barDuration : Number.POSITIVE_INFINITY;
		const next = Math.min(Math.max(el.currentTime + delta, 0), limit);
		el.currentTime = next;
		// 停止中は rAF が回らないので、送った位置を自分で表示へ返す。
		position = next;
		followWaveform(next);
	}

	/** 掴んでいる間も音は追従させる(離すまで待つ理由が無い)。 */
	function onScrubInput(event: Event & { currentTarget: HTMLInputElement }): void {
		const value = Number(event.currentTarget.value);
		scrubbing = value;
		if (audio) audio.currentTime = value;
	}

	function onScrubCommit(event: Event & { currentTarget: HTMLInputElement }): void {
		const value = Number(event.currentTarget.value);
		scrubbing = null;
		position = value;
		if (audio) audio.currentTime = value;
		followWaveform(value);
	}

	/**
	 * Space / 矢印の割り当て(契約⑩)。効くのはこのペインにフォーカスがあるときだけで、
	 * Explorer のキー操作とは競合しない。中の `<button>` や `<input type="range">` に
	 * フォーカスが載っていてもキーはここまで上がってくるので、既定動作を潰してから
	 * 同じ操作へ流す(VideoViewer と同じ整理)。
	 */
	function onKeyDown(event: KeyboardEvent): void {
		if (event.metaKey || event.ctrlKey || event.altKey) return;

		const speedStep = playbackSpeedKeyAction(event);
		if (speedStep !== null) {
			event.preventDefault();
			playbackSpeed = stepPlaybackSpeed(playbackSpeed, speedStep);
			return;
		}

		if (event.key === ' ') {
			event.preventDefault();
			togglePlay();
			return;
		}
		if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;

		event.preventDefault();
		const step = event.shiftKey ? FINE_STEP_SECONDS : COARSE_STEP_SECONDS;
		seekBy(event.key === 'ArrowRight' ? step : -step);
	}
</script>

<!--
	要件#50: 音声はアプリ内で再生する。デコードは WebKit に任せるが、操作はネイティブの
	`controls` ではなく自前のバー ―― 2周目で足す波形帯とシークバーの横軸を一致させるには
	バーの幅と目盛りを自分で持つ必要がある。自動再生はしない(開いた瞬間に音が鳴らない
	こと自体が契約)。
-->
<article class="audio-viewer">
	<header class="audio-toolbar">
		<span class="audio-name" title={uri}>{fileName}</span>
	</header>

	<!--
		キーボード操作の受け口。フォーカスをここに集めることで、Space / 矢印が音声を
		聴いているときだけ効く(契約⑩)。a11y 検査は `role="application"` を対話要素と
		見ないので、フォーカス可能にすることとキーを受けることの両方を咎める。キーで
		操作する面である以上どちらも要るため、この2件だけ黙らせる(VideoViewer と同形)。
	-->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="audio-pane"
		bind:this={pane}
		role="application"
		aria-label="Audio player ({fileName}). Space to play/pause, ←/→ to seek {COARSE_STEP_SECONDS} s, Shift+←/→ to seek {FINE_STEP_SECONDS} s"
		tabindex="0"
		onkeydown={onKeyDown}
	>
		<!--
			映像領域が無いぶん、波形帯が主役として入る器(契約⑨)。動画では帯が
			シークバーの直上の細い添え物だったが、ここでは帯そのものが画面の中身になる。
		-->
		<div class="audio-stage" bind:this={stage}>
			{#if mode === 'inline' && !loadFailed}
				<!--
					The audio spectrum at the playback position (requirement #91 contract 2): above the waveform (the
					audio viewer's player part), with its own divider. Hidden by View > Show Audio Spectrum = neither is in
					the DOM. The canvas spans the band's full width (the 20 Hz to 16 kHz log axis).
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
						{#if spectrumNote}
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
					帯の上端の仕切り(契約⑪)。ドラッグ専用のハンドルで、既定高へ戻す手段
					(ダブルクリック等)は設けない ―― 要件#42 の動画側と同じ整理。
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
					帯の上のホイールで拡大縮小と横送り(契約⑦)。キーボード操作は設けない
					―― ⌘+/− は要件#36 のビューアズームと衝突する。代わりの手は帯の右上の3ボタン。

					`wheel` と `click` はここで受ける(帯は role の無い `<div>` なので、a11y 検査の
					「対話要素でない要素のイベント」は出ない)。帯そのものがクリックでシークできる面で、左右の
					余白で押しても近い端へ跳ぶ(要件#41 追補g 契約5)。クリックの受け口を
					canvas から帯へ広げたぶん「role が無い」「キー操作が無い」は咎められるが、
					キーでのシークはシークバーと ←/→ が持つので、帯にキーの受け口は足さない(この2つだけ黙らせる)。
				-->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div
					class="audio-waveform"
					style="height: {waveformHeight}px"
					onwheel={onWaveformWheel}
					onclick={onWaveformClick}
				>
					<!--
						横軸の器(要件#41 追補g 契約6・7)。帯の両端をつまみの可動域ぶん内側へ
						寄せ、canvas と再生ヘッドをシークバーのつまみの中心と同じ横軸に乗せる。
						幅はここで測る(`waveformWidth` =横軸の長さ)。
					-->
					<div
						class="waveform-axis"
						style="left: {WAVEFORM_AXIS_INSET_PX}px; right: {WAVEFORM_AXIS_INSET_PX}px"
						bind:clientWidth={waveformWidth}
					>
						<!--
							`bind:this` は描画 effect の生命線 ―― これが無いと canvas は永遠に
							undefined で、解析は成功しているのに帯だけが無地になる(2026-09-01 の
							動画側の実機不具合)。AudioViewer.wiring.test.ts が `getContext('2d')` の
							呼び出しでこの結線を見張っている。
						-->
						<canvas
							class="waveform-canvas"
							bind:this={waveformCanvas}
							aria-label="Audio waveform (click to seek)"
						></canvas>
						<!--
							再生ヘッドは窓の中に居るときだけ(契約⑦)。窓の外を端へ clamp して
							描くと、居ない場所にヘッドが立つ。文言が出ている間は出さない。
						-->
						{#if !waveformNote && waveformHeadX !== null}
							<div class="waveform-head" style="transform: translateX({waveformHeadX}px)"></div>
						{/if}
					</div>
					{#if waveformNote}
						<span class="waveform-note">{waveformNote}</span>
					{:else}
						<!--
							ステレオの L/R ラベル(契約⑥)。レーンの器は laneBoxes が決めるので、
							ラベルの縦位置も同じ値から取る(canvas の中に焼き込まないのは、
							テーマ色と文字の描画を DOM に任せるため)。
						-->
						{#each waveformLaneLabels as label (label.text)}
							<span class="waveform-lane-label" style="top: {label.y}px">{label.text}</span>
						{/each}
					{/if}
					<!--
						波形の時間軸ズーム(契約⑦・要件101 契約3)。動画と同じく帯の右上に置き、小さな名前
						「Waveform」を添える。キーボードは割り当てないので、この3つがマウスだけで拡大縮小できる
						唯一の手(帯上の Option+ホイールと並ぶ)。表示はアイコンだけで、読み上げ用の名前は
						aria-label が持つ ―― 動画側と同じ語にしてあるのは、同じ操作を別の名前で呼ばないため。
						器でクリック・ホイールを止める ―― 帯へ上がるとシークや拡大縮小が起きる(押下は止めない)。
					-->
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<div
						class="waveform-zoom"
						onclick={keepInWaveformZoom}
						onwheel={keepInWaveformZoom}
					>
						<span class="waveform-zoom-name" aria-hidden="true">Waveform</span>
						<button
							type="button"
							class="waveform-zoom-button"
							title="Zoom In Waveform (×2)"
							aria-label="Zoom In Waveform"
							onclick={() => zoomWaveformBy(2)}
						>
							<Icon name="zoom-in" size={14} />
						</button>
						<button
							type="button"
							class="waveform-zoom-button"
							title="Zoom Out Waveform (÷2)"
							aria-label="Zoom Out Waveform"
							onclick={() => zoomWaveformBy(0.5)}
						>
							<Icon name="zoom-out" size={14} />
						</button>
						<button
							type="button"
							class="waveform-zoom-button"
							title="Reset Waveform Zoom"
							aria-label="Reset Waveform Zoom"
							onclick={resetWaveformZoom}
						>
							<Icon name="fit" size={14} />
						</button>
					</div>
				</div>
			{/if}
		</div>

		{#if mode === 'inline' && !loadFailed}
			<!--
				src が変われば(別ファイル・ディスク上の変更による版数更新)プレーヤーごと
				作り直す。前のファイルの再生位置や再生中の状態を持ち越さないため。
				`preload` は "metadata" ―― 尺だけ判れば軸は立ち、`vellis-asset:` は Range
				対応(要件#27)なので2時間の素材を丸ごと先読みさせる理由がない。
			-->
			{#key src}
				<audio
					bind:this={audio}
					{src}
					preload="metadata"
					muted={audioMuted}
					onplay={() => (playing = true)}
					onpause={() => (playing = false)}
					onseeked={() => (position = audio?.currentTime ?? 0)}
					onvolumechange={() => (audioMuted = audio?.muted ?? false)}
					ondurationchange={() => (mediaDuration = audio?.duration)}
					onloadedmetadata={(event) => {
						applyPlaybackSpeed(event.currentTarget, playbackSpeed);
						onDisplayed?.();
					}}
					onerror={() => (loadFailed = true)}
				></audio>
			{/key}

			<div class="audio-controls" bind:this={controls}>
				<!--
					シークバーは**全尺のまま据え置き**(要件#47 契約③=案B)。拡大しても
					バーの目盛りは動かず、帯だけが窓を映す ―― 両方が一緒に伸び縮みすると
					「全体のどこを見ているか」を語るものが無くなる。その役目をこの器に
					重ねた窓指標が持つ。
				-->
				<div class="audio-seek-track" bind:clientWidth={seekWidth}>
					<input
						class="audio-seek"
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
							窓指標。`pointer-events: none` でつまみの操作を妨げない。倍率 1 では
							null =出さないので、枠が見えていること自体が「拡大中」の合図になる。
						-->
						<div
							class="seek-window-indicator"
							style="left: {waveformIndicator.left}px; width: {waveformIndicator.width}px"
						></div>
					{/if}
				</div>

				<!--
					ボタンの列(要件101 契約3)。動画と同じ 3 つの組。左の組の秒の送りはキーの ←/→(5 秒)・
					Shift + ←/→(1 秒)と同じ働き。左と右の組のボタンはアイコンと、その下の短い文字
					(`.control-label`)でできていて、文字がそのままボタンの名前になる。列の幅が境より狭いと
					`compact` で文字を見えなくしてアイコンだけにする(契約4。2 段に折り返さない)。
				-->
				<div class="audio-buttons" class:compact={controlsCompact} bind:clientWidth={buttonsWidth}>
					<div class="controls-left">
						<button
							type="button"
							class="audio-button audio-step"
							title="Seek back {COARSE_STEP_SECONDS} s (←)"
							onclick={() => seekBy(-COARSE_STEP_SECONDS)}
						>
							<Icon name="skip-back" />
							<span class="control-label">−{COARSE_STEP_SECONDS} s</span>
						</button>
						<button
							type="button"
							class="audio-button audio-step"
							title="Seek back {FINE_STEP_SECONDS} s (Shift+←)"
							onclick={() => seekBy(-FINE_STEP_SECONDS)}
						>
							<Icon name="step-back" />
							<span class="control-label">−{FINE_STEP_SECONDS} s</span>
						</button>
						<button
							type="button"
							class="audio-button audio-play"
							title={playing ? 'Pause (Space)' : 'Play (Space)'}
							onclick={togglePlay}
						>
							<Icon name={playing ? 'pause' : 'play'} size={18} />
							<span class="control-label">{playing ? 'Pause' : 'Play'}</span>
						</button>
						<button
							type="button"
							class="audio-button audio-step"
							title="Seek forward {FINE_STEP_SECONDS} s (Shift+→)"
							onclick={() => seekBy(FINE_STEP_SECONDS)}
						>
							<Icon name="step-fwd" />
							<span class="control-label">+{FINE_STEP_SECONDS} s</span>
						</button>
						<button
							type="button"
							class="audio-button audio-step"
							title="Seek forward {COARSE_STEP_SECONDS} s (→)"
							onclick={() => seekBy(COARSE_STEP_SECONDS)}
						>
							<Icon name="skip-fwd" />
							<span class="control-label">+{COARSE_STEP_SECONDS} s</span>
						</button>
					</div>

					<div class="controls-center">
						<span class="audio-readout">
							<span class="audio-time">{formatMilliTime(barPosition)}</span>
						</span>
					</div>

					<!--
						右の組。再生の仕方の設定(要件100 の再生速度・消音)。速度のボタンは今の速度と ▾ の印で、
						押すと上へ 7 段のメニューを開く(バーは画面の下にあるため)。x1 以外は強調の色。
					-->
					<div class="controls-right">
						<div class="speed-control" bind:this={speedControl}>
							<button
								type="button"
								class="audio-button speed-button"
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
							class="audio-button audio-mute"
							title={audioMuted ? 'Unmute' : 'Mute'}
							aria-pressed={audioMuted}
							onclick={toggleMute}
						>
							<Icon name={audioMuted ? 'volume-x' : 'volume'} />
							<span class="control-label">{audioMuted ? 'Muted' : 'Mute'}</span>
						</button>
					</div>
				</div>
			</div>
		{:else}
			<div class="audio-placeholder">
				<p class="audio-message">
					{#if mode === 'remote'}
						Remote (ssh) audio cannot be played in the app ({fileName}).
					{:else}
						Could not play this audio ({fileName}).
					{/if}
				</p>
			</div>
		{/if}
	</div>
</article>

<style>
	.audio-viewer {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
		overflow: hidden;
		background-color: var(--color-bg-surface);
	}

	/* ペインの見出し行(Viewer の `.viewer-toolbar` と同じ寸法= モックの `.ph`)。 */
	.audio-toolbar {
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

	.audio-name {
		flex: 1;
		min-width: 0;
		font-size: var(--text-sm);
		color: var(--color-text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/*
	 * 波形帯と操作部をまとめた操作単位。フォーカスリングはこの枠に出す。
	 * 塊は縦中央へ置く(VideoViewer の `.video-pane` と同じ扱い=要件#43 契約①)。
	 */
	.audio-pane {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		overflow: hidden;
		outline-offset: -2px;
	}

	/* 波形帯の器。中身の高さで立ち、収まらないときだけ縮む。 */
	.audio-stage {
		flex: 0 1 auto;
		min-height: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		overflow: hidden;
		padding: 0 12px;
	}

	/*
	 * 帯の上端の掴みしろ(契約⑪)。見た目の線は帯の border が持ち、この要素は
	 * 掴みやすさのための当たり判定。掴んでいる間だけ色が付く。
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

	/* The audio spectrum band (requirement #91): the same band as VideoViewer's. */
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
		margin-bottom: 6px;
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

	/*
	 * 波形帯。`color` は canvas の塗り色をテーマから拾うための置き場で、文字には
	 * 使わない(描画側が getComputedStyle で読む)。
	 */
	.audio-waveform {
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
	 * L/R ラベル(契約⑥)。波形の上に小さく重ねるので、地の色を敷いて読めるようにする。
	 * クリックはラベルを素通りして帯へ届く(帯全域でシークできる)。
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

	/* 縮退の理由と解析中の表示。波形の代わりに帯の中央へ出す(契約⑫)。 */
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

	.audio-controls {
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px 12px 10px;
		border-top: 1px solid var(--color-border);
		background-color: var(--color-bg-surface);
	}

	/* シークバーの器(契約⑦)。窓指標を重ねるための位置基準。 */
	.audio-seek-track {
		position: relative;
		width: 100%;
	}

	/*
	 * 窓指標。バーの上に薄い枠を重ねるだけで、つまみの操作は `pointer-events: none` で
	 * 素通りさせる。目立たせすぎるとバーそのものが読めなくなり、薄すぎると拡大中か
	 * どうかが判らない。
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

	.audio-seek {
		display: block;
		width: 100%;
		margin: 0;
		accent-color: var(--color-accent);
		cursor: pointer;
	}

	.audio-seek:disabled {
		cursor: default;
	}

	/*
	 * ボタンの列(要件101 契約3。動画と同じ形)。3 つの組を grid の `1fr auto 1fr` に置く ―― 左右の列は同じ幅を分け合う
	 * ので、左の組(5 つ)と右の組(1〜2 つ)の幅が違っても中央の組は列の真ん中に立つ。下の余白は
	 * ボタンの下に垂らす文字(`.control-label`)の置き場で、文字を見えなくする狭い幅(`.compact`)では要らない。
	 * 1 行のまま(組の中も折り返さない)。境の幅の見積もりは src/lib/media-controls.ts。
	 */
	.audio-buttons {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		column-gap: 16px;
		padding-bottom: 15px;
	}

	.audio-buttons.compact {
		padding-bottom: 0;
	}

	.controls-left,
	.controls-right {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		gap: 4px;
	}

	.controls-left {
		justify-content: flex-start;
	}

	.controls-center {
		display: flex;
		justify-content: center;
	}

	.controls-right {
		justify-content: flex-end;
	}

	/*
	 * 左と右の組のボタン(要件101 契約2)。枠なしで、アイコンと文字は `--color-text-secondary`。
	 * 文字はボタンの下へ垂らす(絶対配置)ので、ボタンの箱はアイコンの大きさのまま ―― 丸い再生のボタンと
	 * 高さをそろえ、アイコンの中心も文字の並びも 1 本の線に乗る。ホバーは `--color-bg-hover` を敷く。
	 */
	.audio-button {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 40px;
		height: 36px;
		box-sizing: border-box;
		padding: 0 4px;
		font: inherit;
		border: 0;
		border-radius: 6px;
		background-color: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
	}

	.audio-button:hover {
		background-color: var(--color-bg-hover);
	}

	/* ボタンの下の短い文字(=ボタンの名前)。 */
	.control-label {
		position: absolute;
		top: calc(100% + 1px);
		left: 50%;
		transform: translateX(-50%);
		font-size: var(--text-xs);
		font-weight: 500;
		line-height: 1.2;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	/*
	 * 狭いとき(契約4): 文字は見えなくするだけ(visually-hidden)。`display: none` にすると名前が消える。
	 * ボタンはアイコンの幅まで詰める。
	 */
	.audio-buttons.compact .control-label {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}

	/* 丸い再生のボタンは 36px のまま。 */
	.audio-buttons.compact .audio-button:not(.audio-play) {
		min-width: 32px;
	}

	/* 再生は丸い大きなボタン(アクセントの地)。文字は列のほかの文字と同じ色で下に垂らす。 */
	.audio-play {
		width: 36px;
		min-width: 36px;
		padding: 0;
		border-radius: 50%;
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.audio-play:hover {
		background-color: var(--color-accent);
		filter: brightness(1.1);
	}

	.audio-play .control-label {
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

	/* x1 以外は強調の色(契約2・AC-100-3)。`.audio-button` の色に勝つよう 2 つの class で書く。 */
	.audio-button.speed-changed {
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
	.audio-mute[aria-pressed='true'] {
		background-color: var(--color-accent-soft);
		color: var(--color-accent-text);
	}

	/*
	 * 波形のズームの器(契約⑦・要件101 契約3)。帯の右上に重ね、波形の再生ヘッド(z-index 1)より上に
	 * 置く。小さな名前「Waveform」で、何に効くボタンかを示す。
	 */
	.waveform-zoom {
		position: absolute;
		top: 4px;
		right: 4px;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 1px;
		padding: 1px 2px 1px 6px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background-color: var(--color-bg-raised);
		box-shadow: var(--shadow-1);
		cursor: default;
	}

	.waveform-zoom-name {
		margin-right: 2px;
		font-size: 10px;
		font-weight: 600;
		letter-spacing: 0.03em;
		color: var(--color-text-muted);
	}

	.waveform-zoom-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 22px;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background-color: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
	}

	.waveform-zoom-button:hover {
		background-color: var(--color-bg-hover);
	}

	/*
	 * 時刻表示。等幅の数字で桁を固定する — 再生中に数字の幅が変わると、読み取る前に
	 * 表示が動いて位置が判らなくなる。
	 */
	.audio-readout {
		display: flex;
		align-items: stretch;
		border: 1px solid var(--color-border);
		border-radius: 7px;
		overflow: hidden;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
		font-family: var(--font-mono);
		color: var(--color-text-primary);
	}

	.audio-readout > span {
		padding: 4px 10px;
		white-space: nowrap;
	}

	.audio-placeholder {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		text-align: center;
	}

	.audio-message {
		margin: 0;
		font-size: 13px;
		color: var(--color-text-secondary);
	}
</style>
