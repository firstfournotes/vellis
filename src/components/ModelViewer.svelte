<script lang="ts">
	import {
		AmbientLight,
		Box3,
		Color,
		DirectionalLight,
		Group,
		HemisphereLight,
		PerspectiveCamera,
		Scene,
		WebGLRenderer,
		type Object3D,
	} from 'three';
	import { untrack } from 'svelte';
	import { listen } from '$lib/events';
	import { applyCameraDelta, cameraPosition, type CameraState } from '$lib/model-camera';
	import { modelStatsLabel, parseModel } from '$lib/model-viewing';
	import { spaceMouseToCameraDelta, type SpaceMouseAxes } from '$lib/spacemouse';

	let {
		uri,
		src,
		onDisplayed,
		active = true,
		cameraState = $bindable(null),
	}: {
		/** 表示中のファイルの絶対 URI(file: / ssh:)。パースの形式判定と表示名に使う。 */
		uri: string;
		/**
		 * モデル本体を取りにいく `vellis-asset:` URI(`renderForDisplay` が組み立て、
		 * 変更のたび版数が付く)。この文字列が変わったら読み直す。
		 */
		src: string;
		/**
		 * モデルを表示できた(読み込みが `ready` になった)ときに呼ぶ(要件#64 追補f 契約3)。
		 * 大きすぎの断り・解析の失敗・最新でない世代の結果では呼ばない。1 回開くごとに
		 * 1 回へ絞るのはページの側。
		 */
		onDisplayed?: () => void;
		/**
		 * 要件92 第3段b 契約14 の 2: このタブが表か。偽の間は描かない(入力やリサイズが来ても)・SpaceMouse を受けない。
		 * 真に戻ったら今のカメラで 1 回描く。部品は外さない。
		 */
		active?: boolean;
		/**
		 * 今のカメラ(要件92 契約14 の 1: タブごとに持つ)。ビューアが動かすたびに外へ書き出し、ページが bind で控える。
		 * ページが別の値を入れたら(タブへ戻ったときの当て直し)、そのカメラにする(読み込み中なら読み込み終わりに)。
		 * null=モデルから決める初期のカメラ。
		 */
		cameraState?: CameraState | null;
	} = $props();

	/**
	 * 読み込む上限(要件#23 ⑥)。スキャン由来の STL は 100MB 級があり、
	 * パースは WebView のメインスレッドを塞ぐ。上限を超えたファイルは黙って
	 * 固まるのではなくメッセージにして返す — 表示できないことが分かるほうが、
	 * 数十秒無反応になるより良い(判断は実装側 = docs/archives/3d-model-viewing.md §3 のリスク項)。
	 */
	const MAX_BYTES = 256 * 1024 * 1024;

	/**
	 * 上限超えのエラー(文言は総量の問い合わせ・`arrayBuffer()` の前の先読み・後の判定で共通)。
	 * MB は切り上げる(追補e)— 四捨五入だと上限を少し超えただけのファイルが
	 * 「256MB; limit 256MB」と出て、上限と同じなのに断られたように読めるため。
	 */
	function tooLargeError(bytes: number): Error {
		const mb = Math.ceil(bytes / (1024 * 1024));
		return new Error(`The file is too large (${mb}MB; limit 256MB)`);
	}

	/**
	 * 応答の `Content-Length`(要件#23 追補c)。無い・数でないときは null
	 * (`headers` 自体が無い応答も無いのと同じに扱う)。
	 */
	function declaredLength(response: Response): number | null {
		const header = response.headers?.get('content-length');
		if (header == null) return null;
		const bytes = Number(header);
		return Number.isFinite(bytes) ? bytes : null;
	}

	/**
	 * 本文を取る前に総量を問い合わせる(要件#23 追補d)。`vellis-asset` は Range の無い要求だと
	 * Rust 側がファイルを丸ごと読むので、`Content-Length` の先読み(追補c)では手遅れになる。
	 * `Range: bytes=0-0` なら Rust 側は 1 バイトだけ読み、206 の `Content-Range`
	 * (`bytes 0-0/<total>`)に総量を載せて返す。
	 *
	 * 総量が分からないとき(206 でない・`Content-Range` が無い・総量が `*`・問い合わせの失敗)は
	 * null = 呼び出し側は今までどおり本文を取る。206 の `Content-Length` は 1 なので総量には使わない。
	 * 応答の本文は読まずに捨てる(Range を無視した 200 なら全本文そのもの= 避けたかった複製)。
	 */
	async function probeTotalBytes(assetSrc: string): Promise<number | null> {
		let response: Response;
		try {
			response = await fetch(assetSrc, { headers: { Range: 'bytes=0-0' } });
		} catch {
			return null;
		}
		response.body?.cancel().catch(() => undefined);
		if (response.status !== 206) return null;
		const match = /^bytes \d+-\d+\/(\d+)$/.exec(response.headers?.get('content-range')?.trim() ?? '');
		if (!match) return null;
		const total = Number(match[1]);
		return Number.isFinite(total) ? total : null;
	}

	/** 視野角(deg)。初期カメラの距離もこの値から決まる。 */
	const FOV = 45;

	/** 1px ドラッグあたりの回転量(rad)。1画面ぶきのドラッグでおよそ半周する。 */
	const ROTATE_PER_PIXEL = 0.008;

	/** ホイール 1 単位あたりのズーム係数の指数。手前へ回すと寄る。 */
	const ZOOM_PER_WHEEL = 0.0015;

	/** 初期視点の振り(rad)。旧 yaw/pitch 仕様と同じ「斜め上前方」の見え方。 */
	const INITIAL_YAW = 0.6;
	const INITIAL_PITCH = 0.4;

	// `stats` はツールバーに出す文言そのもの(「12 triangles」「8 points」)。
	// 何を数えるかは描画対象の種別で変わるので、判断は `modelStatsLabel`(要件#58 ④)
	// に置き、ここでは受け取った文字列を貼るだけにする。
	type LoadState =
		| { kind: 'loading' }
		| { kind: 'ready'; stats: string }
		| { kind: 'error'; message: string };

	let stage = $state<HTMLDivElement | null>(null);
	let load = $state<LoadState>({ kind: 'loading' });

	let fileName = $derived(uri.slice(uri.lastIndexOf('/') + 1));

	// --- three.js 側の可変物 ------------------------------------------------
	// Svelte の $state には載せない: 毎フレーム触る対象をリアクティブにしても
	// 得がなく、描画は `requestRender` が明示的に回す(常時 rAF は回さない)。
	let renderer: WebGLRenderer | null = null;
	let scene: Scene | null = null;
	let camera: PerspectiveCamera | null = null;
	let modelRoot: Group | null = null;
	let renderPending = false;

	/** 現在のカメラ状態。マウスも SpaceMouse(要件#24)もここへデルタを書く。 */
	let cam: CameraState = { target: [0, 0, 0], distance: 10, orientation: [0, 0, 0, 1] };
	/** 最後に外へ書き出した(または受け取った)カメラ。`cameraState` がこれと違えば外から入れられた値。 */
	let written: CameraState | null = null;
	/** 読み込み中に外から入れられたカメラ(読み込み終わりに当てる)。null=モデルから決める初期のカメラ。 */
	let pendingCamera: CameraState | null = null;

	/** カメラを変えて外へ書き出す(マウス・SpaceMouse・リセット・読み込み)。 */
	function setCamera(next: CameraState): void {
		cam = next;
		written = next;
		cameraState = next;
	}

	// 外から入れられたカメラ(要件92 契約14 の 1)を当てる。
	$effect(() => {
		const next = cameraState;
		untrack(() => {
			if (next === written) return;
			written = next;
			if (!next) {
				// 外が初期のカメラに戻した(別の文書へ移った)。読み込み中なら、前に入れられた値も当てない。
				pendingCamera = null;
				return;
			}
			if (load.kind !== 'ready') {
				pendingCamera = next;
				return;
			}
			cam = next;
			syncCamera();
		});
	});
	/** 初期カメラ(「視点をリセット」で戻る先)。 */
	let initialCameraState: CameraState = cam;
	/** モデルの代表寸法。パン量とクリップ面の基準。 */
	let modelRadius = 1;

	/** 描画を1フレーム後に1回だけ回す。連続した状態変化をまとめる。 */
	function requestRender(): void {
		if (!active || renderPending || !renderer || !scene || !camera) return;
		renderPending = true;
		requestAnimationFrame(() => {
			renderPending = false;
			if (!active || !renderer || !scene || !camera) return;
			renderer.render(scene, camera);
		});
	}

	// 表に戻ったら描き直す(隠れている間のリサイズ・カメラの変化を画に映す)。
	$effect(() => {
		if (active) untrack(() => requestRender());
	});

	/**
	 * カメラ状態(VM)を three.js のカメラへ写す。写像はこの1箇所だけ。
	 *
	 * `orientation` は three.js の既定カメラと同じ規約(−Z 視・up +Y)なので
	 * `camera.quaternion` へそのまま入る。`lookAt` は使わない — ロール(要件#26)は
	 * 「どちらが上か」ごと姿勢に含まれており、lookAt は up を +Y へ引き戻して
	 * それを捨ててしまう。
	 */
	function syncCamera(): void {
		if (!camera) return;
		const [x, y, z] = cameraPosition(cam);
		camera.position.set(x, y, z);
		camera.quaternion.set(...cam.orientation);
		camera.near = Math.max(cam.distance / 1000, modelRadius / 1000, 1e-4);
		camera.far = cam.distance + modelRadius * 20;
		camera.updateProjectionMatrix();
		requestRender();
	}

	/** マウス・(要件#24 では SpaceMouse)からのデルタを適用する唯一の入口。 */
	function applyDelta(delta: Parameters<typeof applyCameraDelta>[1]): void {
		setCamera(applyCameraDelta(cam, delta));
		syncCamera();
	}

	/** three.js の入れ物を1度だけ組む(ライティングは固定・モデルだけ差し替える)。 */
	function ensureScene(host: HTMLDivElement): void {
		if (renderer) return;
		// 背景は描かない(alpha)。テーマ追従は canvas の CSS 背景に任せる —
		// クリア色をテーマから読むより、テーマ切替に自動で追いつく(要件#16 ⑤と同じ考え)。
		renderer = new WebGLRenderer({ antialias: true, alpha: true });
		renderer.setPixelRatio(window.devicePixelRatio);
		renderer.setClearAlpha(0);
		host.appendChild(renderer.domElement);

		scene = new Scene();
		scene.background = null;
		// 天空光 + 前方からの主光 + 環境光。CAD ビューアの常識的な既定で、
		// 単色マテリアルでも面の向きが読める明るさにしてある。
		scene.add(new HemisphereLight(new Color(0xffffff), new Color(0x444450), 1.6));
		const key = new DirectionalLight(0xffffff, 1.8);
		key.position.set(1, 1.5, 1);
		scene.add(key);
		const fill = new DirectionalLight(0xffffff, 0.6);
		fill.position.set(-1, -0.5, -1);
		scene.add(fill);
		scene.add(new AmbientLight(0xffffff, 0.5));

		modelRoot = new Group();
		scene.add(modelRoot);

		camera = new PerspectiveCamera(FOV, 1, 0.01, 1000);
		resize();
	}

	/** 描画面をコンテナの大きさに合わせる。 */
	function resize(): void {
		if (!renderer || !camera || !stage) return;
		const width = Math.max(stage.clientWidth, 1);
		const height = Math.max(stage.clientHeight, 1);
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.updateProjectionMatrix();
		requestRender();
	}

	/** バウンディングボックス全体が画面に収まるカメラ状態(初期視点)。 */
	function frameBounds(bounds: { min: [number, number, number]; max: [number, number, number] }) {
		const center: [number, number, number] = [
			(bounds.min[0] + bounds.max[0]) / 2,
			(bounds.min[1] + bounds.max[1]) / 2,
			(bounds.min[2] + bounds.max[2]) / 2,
		];
		const radius =
			Math.max(
				Math.hypot(
					bounds.max[0] - bounds.min[0],
					bounds.max[1] - bounds.min[1],
					bounds.max[2] - bounds.min[2],
				) / 2,
				1e-6,
			) || 1;
		modelRadius = radius;
		// 半径ぶんの球が視野に収まる距離に、少し余裕(1.4倍)を持たせる。
		const distance = (radius / Math.sin((FOV * Math.PI) / 360)) * 1.4;
		// 斜め上前方から見下ろす向き。真正面より立体が分かりやすい。正面(単位姿勢)
		// から画面縦軸に INITIAL_YAW・横軸に −INITIAL_PITCH(上へ回り込む向き)。
		const front: CameraState = { target: center, distance, orientation: [0, 0, 0, 1] };
		return applyCameraDelta(applyCameraDelta(front, { rotateY: INITIAL_YAW }), {
			rotateX: -INITIAL_PITCH,
		});
	}

	/** オブジェクト以下の形状・材質の GPU 資源を解放する。 */
	function disposeObject(object: Object3D): void {
		object.traverse((node: Object3D) => {
			const mesh = node as { geometry?: { dispose(): void }; material?: unknown };
			mesh.geometry?.dispose();
			const material = mesh.material;
			for (const m of Array.isArray(material) ? material : [material]) {
				(m as { dispose?: () => void } | undefined)?.dispose?.();
			}
		});
	}

	/** 前のモデルを外して GPU 資源を解放する(ファイル切替・変更再読込のたび)。 */
	function disposeModel(): void {
		if (!modelRoot) return;
		for (const child of [...modelRoot.children]) {
			modelRoot.remove(child);
			disposeObject(child);
		}
	}

	/**
	 * 読み込みの世代(要件#23 追補a)。`loadModel` のたびに 1 つ進め、fetch・解析の
	 * 完了時点で自分が最新かを確かめる。`src` が続けて変わったとき(監視中のファイルが
	 * 続けて書き換わる)、遅れて届いた古い読み込みが新しい表示を上書きしないため。
	 * コンポーネントが外れたときにも 1 つ進める(追補b)= 外れたあとに終わった読み込みは
	 * どの世代にも当たらず、外れた host に renderer を作り直さない。
	 */
	let loadGeneration = 0;

	/**
	 * モデルを取りに行って描く。`src` が変わるたびに走る(初回表示・ファイル切替・
	 * `binary_file_changed` による版数の更新 = 要件#22 の機構)。
	 * 最新でない世代の結果は載せず(作った形状・材質は捨てる)、失敗も表示しない。
	 */
	async function loadModel(assetSrc: string, host: HTMLDivElement): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		load = { kind: 'loading' };
		try {
			// 総量の問い合わせの後にも世代を確かめる(追補d)= 古い読み込みは問い合わせの
			// 結果(失敗も含む)で何もせず、本文も取りに行かない。
			const total = await probeTotalBytes(assetSrc);
			if (!isCurrent()) return;
			if (total !== null && total > MAX_BYTES) throw tooLargeError(total);
			const response = await fetch(assetSrc);
			// 最新でなければ本文を読まずに抜ける(追補b)。
			if (!isCurrent()) return;
			if (!response.ok) throw new Error(`Could not load the model (HTTP ${response.status})`);
			// 申告が上限を超えていれば本文をメモリに載せずに断る(追補c)。
			const declared = declaredLength(response);
			if (declared !== null && declared > MAX_BYTES) throw tooLargeError(declared);
			const buffer = await response.arrayBuffer();
			if (!isCurrent()) return;
			if (buffer.byteLength > MAX_BYTES) throw tooLargeError(buffer.byteLength);
			const model = await parseModel(uri, buffer);
			if (!isCurrent()) {
				disposeObject(model.object);
				return;
			}

			ensureScene(host);
			disposeModel();
			modelRoot?.add(model.object);

			initialCameraState = frameBounds(model.bounds);
			setCamera(pendingCamera ?? initialCameraState);
			pendingCamera = null;
			resize();
			syncCamera();
			load = { kind: 'ready', stats: modelStatsLabel(model) };
		} catch (error) {
			if (!isCurrent()) return;
			disposeModel();
			load = {
				kind: 'error',
				message: error instanceof Error ? error.message : 'Could not display the model',
			};
			return;
		}
		// ここに来るのは最新の世代で形状をシーンに載せた後だけ(上の早期 return と catch を
		// 抜けた)。表示の成功をページへ伝える(要件#64 追補f 契約3)。
		onDisplayed?.();
	}

	// --- マウス操作(要件#23): イベント → デルタ → VM の一方向 --------------
	// 左ドラッグ=回転・右ドラッグ=パン・ホイール=ズーム。ボタンごとの意味づけは
	// ここだけが持ち、動きの合成は `applyCameraDelta` に任せる。
	let drag: { pointerId: number; mode: 'rotate' | 'pan'; x: number; y: number } | null = null;

	function onPointerDown(event: PointerEvent): void {
		if (load.kind !== 'ready') return;
		const mode = event.button === 0 ? 'rotate' : event.button === 2 ? 'pan' : null;
		if (mode === null) return;
		drag = { pointerId: event.pointerId, mode, x: event.clientX, y: event.clientY };
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		event.preventDefault();
	}

	function onPointerMove(event: PointerEvent): void {
		if (!drag || drag.pointerId !== event.pointerId) return;
		const dx = event.clientX - drag.x;
		const dy = event.clientY - drag.y;
		drag = { ...drag, x: event.clientX, y: event.clientY };
		if (drag.mode === 'rotate') {
			// トラックボール(要件#26): 横ドラッグ = 画面縦軸回り・縦ドラッグ =
			// 画面横軸回り。どちらも負符号なのは「モデルを掴んで転がす」向き —
			// 右へ引けばモデルの右面が手前に来る(= カメラは左へ回り込む)。
			// 見た目の向きは旧ターンテーブル(yaw:-dx・pitch:+dy)と同じ。
			applyDelta({ rotateY: -dx * ROTATE_PER_PIXEL, rotateX: -dy * ROTATE_PER_PIXEL });
			return;
		}
		// パンは「掴んだ点が指について来る」量。画面 1px が world で何単位かは
		// 距離と視野角で決まる(target を逆向きに動かすとモデルが指に付いてくる)。
		const height = Math.max(stage?.clientHeight ?? 1, 1);
		const unitsPerPixel =
			(2 * cam.distance * Math.tan((FOV * Math.PI) / 360)) / height;
		applyDelta({ panX: -dx * unitsPerPixel, panY: dy * unitsPerPixel });
	}

	function onPointerUp(event: PointerEvent): void {
		if (!drag || drag.pointerId !== event.pointerId) return;
		const host = event.currentTarget as HTMLElement;
		if (host.hasPointerCapture(event.pointerId)) host.releasePointerCapture(event.pointerId);
		drag = null;
	}

	function onWheel(event: WheelEvent): void {
		if (load.kind !== 'ready') return;
		event.preventDefault();
		applyDelta({ zoom: Math.exp(event.deltaY * ZOOM_PER_WHEEL) });
	}

	// --- SpaceMouse 操作(要件#24): Rust の HID 読み → イベント → 同じ VM ------
	// 軸の割り当てと不感帯・感度は `spacemouse.ts` が持ち、ここは「表示中だけ
	// 聞く」「パン量を今の距離に合わせる」の 2 点だけを足す。

	/** フル倒し 1 イベントで画面高の何割ぶんパンするか。 */
	const SPACEMOUSE_PAN_SCREEN_FRACTION = 0.015;

	function onSpaceMouseInput(axes: SpaceMouseAxes): void {
		if (load.kind !== 'ready' || !active) return;
		// 前面のウィンドウだけが受ける(要件#24 追補b)。Rust は全ウィンドウへ同じ
		// イベントを配るので、受け取る側で絞る(raw HID / SDK 両経路共通の1か所)。
		// 前面は切り替わるので判定はイベントごと。Vellis が裏にいるときは
		// どのビューアも動かない(raw HID 経路でも他アプリ操作中に勝手に動かない)。
		if (!document.hasFocus()) return;
		// パンだけは world 単位なので、マウスのドラッグと同じ考えで
		// 「今見えている高さ」から換算する(寄っているときは細かく動く)。
		const visibleHeight = 2 * cam.distance * Math.tan((FOV * Math.PI) / 360);
		applyDelta(
			spaceMouseToCameraDelta(axes, {
				panSensitivity: visibleHeight * SPACEMOUSE_PAN_SCREEN_FRACTION,
			}),
		);
	}

	// 購読はこのコンポーネントが生きている間だけ = 3D を表示していないときの
	// デバイス操作はカメラに届かない(他のビューアへ切り替えれば解除される)。
	$effect(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void listen<SpaceMouseAxes>('spacemouse_input', (event) => onSpaceMouseInput(event.payload))
			.then((off) => {
				if (disposed) off();
				else unlisten = off;
			})
			.catch(() => {
				// イベント購読に失敗しても 3D 表示自体は使える(マウス操作は生きている)。
			});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	function resetView(): void {
		setCamera(initialCameraState);
		syncCamera();
	}

	// `src` が変わるたび読み直す。表示中のファイルがディスク上で変わったときも
	// 版数付きの新しい src が降ってくるので、この1本で変更追従になる(要件#22)。
	$effect(() => {
		const assetSrc = src;
		const host = stage;
		if (!host) return;
		void loadModel(assetSrc, host);
	});

	// 表示領域の伸縮に追従する(Explorer の幅変更・ウインドウリサイズ)。
	$effect(() => {
		const host = stage;
		if (!host) return;
		const observer = new ResizeObserver(() => resize());
		observer.observe(host);
		return () => observer.disconnect();
	});

	// ウインドウを閉じる / 別のビューアへ切り替わるときに GPU 資源を返す。
	// 世代も進めて、途中の読み込みを最新でなくする(追補b)。
	$effect(() => {
		return () => {
			loadGeneration += 1;
			disposeModel();
			renderer?.dispose();
			renderer?.domElement.remove();
			renderer = null;
			scene = null;
			camera = null;
			modelRoot = null;
		};
	});
</script>

<!--
	要件#23: STL / 3MF は 3D シーンとして見せる。本体バイトは文書ペイロードには
	載らず、`vellis-asset:` から fetch する(要件#16 の画像と同じ流儀)。
	マーク・部分選択コピーは 3D に意味がないので置かない(ImageViewer と同じ整理)。
-->
<article class="model-viewer">
	<header class="model-toolbar">
		<button
			type="button"
			class="toolbar-button"
			title="Return to the initial view"
			onclick={resetView}
			disabled={load.kind !== 'ready'}
		>
			Reset View
		</button>
		<span class="model-name" title={uri}>{fileName}</span>
		{#if load.kind === 'ready'}
			<span class="model-stats">{load.stats}</span>
		{/if}
	</header>

	<!--
		操作面。右ドラッグをパンに使うので、コンテキストメニューは抑止する
		(抑止しないと押した瞬間にメニューが出てドラッグが途切れる)。
	-->
	<div
		class="model-stage"
		bind:this={stage}
		role="application"
		aria-label="3D model view ({fileName}). Drag to rotate, right-drag to pan, scroll to zoom"
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={onPointerUp}
		onwheel={onWheel}
		oncontextmenu={(e) => e.preventDefault()}
	>
		{#if load.kind === 'loading'}
			<p class="model-message">Loading… ({fileName})</p>
		{:else if load.kind === 'error'}
			<p class="model-message">{load.message}</p>
		{/if}
	</div>
</article>

<style>
	.model-viewer {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
		overflow: hidden;
		background-color: var(--color-bg-surface);
	}

	.model-toolbar {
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
	.toolbar-button {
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

	.toolbar-button:hover:not(:disabled) {
		background-image: linear-gradient(var(--color-bg-hover), var(--color-bg-hover));
	}

	.toolbar-button:disabled {
		opacity: 0.5;
		cursor: default;
		background-image: none;
	}

	.model-name {
		font-size: var(--text-sm);
		color: var(--color-text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.model-stats {
		margin-left: auto;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
		color: var(--color-text-muted);
	}

	/*
	 * 描画面。canvas 自体は透明で描くので、背景はここのテーマ色がそのまま出る
	 * (テーマ切替に追従する)。`touch-action: none` はドラッグ中に WebView が
	 * スクロール/ズームのジェスチャを横取りしないため。
	 */
	.model-stage {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		overflow: hidden;
		background-color: var(--color-bg-base);
		touch-action: none;
	}

	.model-stage :global(canvas) {
		display: block;
		width: 100%;
		height: 100%;
	}

	.model-message {
		margin: auto;
		font-size: var(--text-md);
		color: var(--color-text-secondary);
	}
</style>
