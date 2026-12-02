/**
 * サイド領域の配置の保存値(要件92 契約4 の 5・契約6 の 4・AC-92-3。設計記録 §3.1)。
 *
 * - 置き場は localStorage の 1 キー(`vellis.side-layout`)で、アプリ全体で 1 つ。全部の窓が `storage` イベントで追う
 * - 読むときは `normalizeSideLayout` で正す(壊れた JSON・型違い・知らない識別子・範囲外の幅)
 * - `vellis.side-layout` が無い初回だけ、今までの保存値(要件9 の Explorer の幅・要件64 の Recent Files の開閉と高さ)を
 *   移し替える。今までの保存値は消さない・書き換えない(古い版へ戻しても壊れない)。移し替えた値はここでは書かない
 *   (初めて配置が変わったときにページが保存する)
 * - localStorage が使えなくても落とさない(読みは既定・書きは黙って諦める)
 */
import type { PanelDefinition } from './panel-registry';
import { MIN_SIDE_WIDTH, defaultSideLayout, normalizeSideLayout, type SideLayout } from './side-layout';
import { PANE_WIDTH_STORAGE_KEY } from '$lib/pane-resize';
import { SECTION_EXPANDED_STORAGE_KEY, SECTION_HEIGHT_STORAGE_KEY } from '$lib/recent-files-section';

export const SIDE_LAYOUT_STORAGE_KEY = 'vellis.side-layout';

export function serializeSideLayout(layout: SideLayout): string {
	return JSON.stringify(layout);
}

/** JSON を読めない・null → 既定。読めたら登録簿で正す。 */
export function parseSideLayout(raw: string | null, registry: PanelDefinition[]): SideLayout {
	if (raw === null) return defaultSideLayout(registry);
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return defaultSideLayout(registry);
	}
	return normalizeSideLayout(value, registry);
}

function readItem(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

/** 正の有限数の文字列なら数(それ以外は null)。 */
function positiveNumber(raw: string | null): number | null {
	if (raw === null) return null;
	const n = Number.parseFloat(raw);
	return Number.isFinite(n) && n > 0 ? n : null;
}

/** `vellis.side-layout` が無い初回: 既定に今までの保存値を移し替える(要件9・64 への波及)。 */
function migrateLegacy(registry: PanelDefinition[]): SideLayout {
	const layout = defaultSideLayout(registry);
	const width = positiveNumber(readItem(PANE_WIDTH_STORAGE_KEY));
	if (width !== null) layout.sides.left.width = Math.max(MIN_SIDE_WIDTH, width);
	const known = registry.some((row) => row.id === 'recent-files');
	if (known && readItem(SECTION_EXPANDED_STORAGE_KEY) === 'false') layout.folded.push('recent-files');
	const height = positiveNumber(readItem(SECTION_HEIGHT_STORAGE_KEY));
	if (known && height !== null) layout.heights['recent-files'] = height;
	return layout;
}

/** 起動時に 1 回読む。保存値が無ければ今までの保存値を移し替えた既定。 */
export function loadSideLayout(registry: PanelDefinition[]): SideLayout {
	const raw = readItem(SIDE_LAYOUT_STORAGE_KEY);
	if (raw === null) return migrateLegacy(registry);
	return parseSideLayout(raw, registry);
}

/** 配置が変わるたびに書く。失敗(容量・権限)は黙って諦める(この窓の表示はそのまま)。 */
export function saveSideLayout(layout: SideLayout): void {
	try {
		localStorage.setItem(SIDE_LAYOUT_STORAGE_KEY, serializeSideLayout(layout));
	} catch {
		// 保存できなくてもこの窓の配置は効いている。
	}
}

/**
 * 他の窓の保存(`storage` イベント)に追う(契約4 の 5)。`SIDE_LAYOUT_STORAGE_KEY` のときだけ、新しい値を登録簿で
 * 正して渡す(消された・壊れた値は既定)。返り値で購読を解く。
 */
export function watchSideLayout(registry: PanelDefinition[], onChange: (layout: SideLayout) => void): () => void {
	if (typeof window === 'undefined') return () => {};
	const onStorage = (event: StorageEvent) => {
		if (event.key !== SIDE_LAYOUT_STORAGE_KEY) return;
		onChange(parseSideLayout(event.newValue, registry));
	};
	window.addEventListener('storage', onStorage);
	return () => window.removeEventListener('storage', onStorage);
}
