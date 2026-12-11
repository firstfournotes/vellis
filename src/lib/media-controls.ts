/**
 * 動画と音声の操作部の、狭いときの判定(要件101 契約4・AC-101-5)。
 *
 * ボタンの列(`.video-buttons` / `.audio-buttons`)は左・中央・右の 3 つの組で、左と右の組のボタンは
 * アイコンと、その下の短い文字(`.control-label`)でできている。列の幅がこの境より狭いと、列に class
 * `compact` を付けて文字を見えなくし(visually-hidden。名前は変わらない)、ボタンの幅を詰めてアイコンだけにする。
 * 2 段に折り返さない。
 */

/**
 * 境の幅(px)= 文字ありの 3 組が重ならず、中央の組が列の真ん中に立つ最小の幅に、余裕を足したもの。
 *
 * 見積もり(VideoViewer.svelte / AudioViewer.svelte の CSS の値。ライト・既定の文字の大きさ):
 * - 左の組(動画の索引あり=最も広い): 文字ありのボタン 4 つ × 40px(min-width)+ 丸い再生 36px
 *   + 間 4 つ × 4px = 212px。音声(−5 s … +5 s)も同じ形で 212px
 * - 右の組: 消音 40px。要件100 で速度のボタンが 1 つ増えても 100px 前後で、左の組より狭い
 * - 列は grid の `1fr auto 1fr` なので、中央を真ん中に保つには左右の列がどちらも広い方(左の組)の幅を持つ
 *   = 2 × 212px
 * - 中央の組(動画の 3 表記・最も広い場合): 等幅 12px(SF Mono の送り幅 ≈ 7.2px)で
 *   時刻 `00:00:00.000` 12 字 + フレーム `#123456` 7 字 + SMPTE `00:00:00:00` 11 字 = 30 字 ≈ 216px、
 *   各枠の左右の余白 3 × 20px と縁の線 4px を足して ≈ 280px
 * - 組の間 2 × 16px(column-gap)= 32px
 * - 合計 2 × 212 + 280 + 32 = 736px。文字の描画の差(フォントの代替・太さ)と要件100 の分の余裕に 24px を足して 760px
 *
 * 文字なし(compact)ではボタンが 32px に詰まり、左の組は 180px → 2 × 180 + 280 + 32 = 672px で収まる
 * (境より 40px 狭い 720px でも 3 組が重ならない)。値は実機のゲート(tests/e2e/specs/req101-gate.e2e.ts)で確かめる。
 */
export const MEDIA_CONTROLS_COMPACT_WIDTH_PX = 760;

/**
 * 列の幅 `width`(px)で、文字を見えなくしてアイコンだけにするか。
 * `0 < width < 境` のとき true。0・NaN(まだ測れていない)・負・無限大は false ―― 測る前に文字を消さない。
 */
export function mediaControlsCompact(width: number): boolean {
	return width > 0 && width < MEDIA_CONTROLS_COMPACT_WIDTH_PX;
}
