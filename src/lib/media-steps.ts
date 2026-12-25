/**
 * プレーヤーの ← / → の歩幅。キーの処理・プレーヤーの中の一覧(要件105)・ショートカットの一覧(要件130)が同じ数を使う。
 * `$lib/shortcuts` と `$lib/video-frame`・`$lib/media-shortcuts` の循環を避けるため、数だけをここに置く。
 */

/** 動画の Shift + ← / → のフレーム数(要件#37 契約④)。±1 の側は固定で、粗い方の歩幅だけをここで調整できる。 */
export const LARGE_FRAME_STEP = 10;
/** 音声の ← / → の秒送り(要件#42 契約⑩)。音声にフレームは無いのでコマ送りを秒送りへ置き換える。 */
export const COARSE_STEP_SECONDS = 5;
/** 音声の Shift + ← / → の細かい秒送り(要件#42 契約⑩)。 */
export const FINE_STEP_SECONDS = 1;
