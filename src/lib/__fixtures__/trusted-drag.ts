/**
 * 要件121 のテストのフィクスチャ: OS からのドラッグ(dragenter・dragover・dragleave・drop)を、本物と同じ isTrusted = true で流す。
 * src/components/Explorer.*.wiring.test.ts が使う(component プロジェクト・JSDOM)。
 *
 * jsdom は dispatchEvent した事象の isTrusted を必ず false にし、上書きもできない。そこで TerminalView.drop.wiring.test.ts の
 * trustedDrop と同じく、jsdom の内部(`lib/jsdom/living/helpers/events.js` の createAnEvent と `lib/generated/idl/utils.js` の
 * impl ↔ wrapper)で事象を作り、impl の `_dispatch` で流す(部品が isTrusted を見ても見なくても、本物のドロップとして届く)。
 * 内部の経路が変わったら(jsdom の大きな更新)このヘルパを直す(`trustedDrag` が分かる文言で落ちる)。
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { FakeItemList } from './explorer-drop-entries';

// テストを動かす場所(worktree)から上へ node_modules を探す
const require = createRequire(resolve(process.cwd(), 'package.json'));

export interface FakeTransfer {
	types: string[];
	files: File[];
	items: FakeItemList | unknown[];
	dropEffect: string;
	effectAllowed: string;
	getData(): string;
	setData(): void;
	clearData(): void;
}

export function transferOf(types: string[], items: FakeItemList | unknown[] = [], files: File[] = []): FakeTransfer {
	return { types, files, items, dropEffect: 'none', effectAllowed: 'all', getData: () => '', setData: () => {}, clearData: () => {} };
}

export type DragType = 'dragenter' | 'dragover' | 'dragleave' | 'drop';

type Impl = { _globalObject: unknown; _dispatch: (impl: unknown) => boolean };

/**
 * `type` の事象を `target` に isTrusted = true で流す(bubbles・cancelable)。`relatedTarget` は dragleave の行き先
 * (窓の外なら document.body など)。返り値は流した事象(defaultPrevented を見る)。
 */
export function trustedDrag(type: DragType, target: Element, transfer: FakeTransfer, relatedTarget: Element | null = null): Event {
	let createAnEvent: (type: string, globalObject: unknown, iface: unknown, attrs: Record<string, unknown>) => unknown;
	let utils: { implForWrapper: (w: unknown) => Impl | undefined; wrapperForImpl: (i: unknown) => Event };
	let MouseEventInterface: unknown;
	try {
		({ createAnEvent } = require('jsdom/lib/jsdom/living/helpers/events.js'));
		utils = require('jsdom/lib/generated/idl/utils.js');
		MouseEventInterface = require('jsdom/lib/generated/idl/MouseEvent.js');
	} catch (err) {
		throw new Error(`trustedDrag: jsdom の内部の経路が変わった(jsdom を更新したならヘルパを直す): ${String(err)}`);
	}
	const targetImpl = utils.implForWrapper(target);
	if (!targetImpl) throw new Error('trustedDrag: implForWrapper が undefined(vitest と test の jsdom が別のインスタンス)');
	const rect = target.getBoundingClientRect();
	const attrs: Record<string, unknown> = { bubbles: true, cancelable: true, composed: true, clientX: rect.left + 4, clientY: rect.top + 4 };
	if (relatedTarget) attrs.relatedTarget = utils.implForWrapper(relatedTarget);
	const impl = createAnEvent(type, targetImpl._globalObject, MouseEventInterface, attrs);
	const wrapper = utils.wrapperForImpl(impl);
	Object.defineProperty(wrapper, 'dataTransfer', { value: transfer });
	targetImpl._dispatch(impl);
	return wrapper;
}

/**
 * OS から `target` へ落とす一続き: dragenter → dragover → drop(どれも isTrusted)。drop の事象が終わったら items を
 * 読めなくする(本物と同じ。ドラッグ中の dragenter / dragover の間も items の中身は読めない=保護された状態)。
 * 返り値は drop の事象。
 */
export function osDrop(target: Element, items: FakeItemList, files: File[] = []): Event {
	const alive = items.alive;
	items.alive = false;
	const during = transferOf(['Files'], items, files);
	trustedDrag('dragenter', target, during);
	trustedDrag('dragover', target, during);
	items.alive = alive;
	const ev = trustedDrag('drop', target, transferOf(['Files'], items, files));
	items.alive = false;
	return ev;
}
