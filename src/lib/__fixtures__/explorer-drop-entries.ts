/**
 * 要件121 のテストのフィクスチャ: OS から落としたもの(`DataTransfer.items` の `webkitGetAsEntry()` が返す
 * FileSystemEntry)のフェイク。src/lib/explorer-drop.acceptance.test.ts と src/components/Explorer.*.wiring.test.ts が使う。
 *
 * - ファイル: `{ isFile: true, isDirectory: false, name, fullPath, file(ok, err) }`。`file()` は非同期に File を返す
 *   (`unreadable` なら err)。`wholeReadForbidden` なら、返す File の `arrayBuffer`・`text`・`stream` が投げる
 *   (中身は `slice()` で切り出して読むこと=一度にメモリへ載せない)
 * - フォルダ: `{ isFile: false, isDirectory: true, name, fullPath, createReader() }`。`readEntries` は本物の WebKit と同じく
 *   何回かに分けて返し(既定 2 個ずつ)、尽きたら `[]`。`unreadable` なら err
 * - シンボリックリンクに当たるもの: `{ isFile: false, isDirectory: false }`(ファイルでもフォルダでもない)
 * - `itemsOf(entries)`: DataTransferItemList と同じ形(`kind: 'file'`・`webkitGetAsEntry()`)。`alive = false` にすると
 *   `webkitGetAsEntry()` が null を返す(本物の drop は、drop の事象が終わると items を読めなくなる)
 */

export interface FakeFileEntry {
	isFile: true;
	isDirectory: false;
	name: string;
	fullPath: string;
	file(ok: (f: File) => void, err?: (e: unknown) => void): void;
	/** テスト用: file() が返す File(読み方を確かめる)。 */
	readonly blob: File;
	/** テスト用: file() が呼ばれた回数。 */
	readonly fileCalls: number;
}

export interface FakeDirEntry {
	isFile: false;
	isDirectory: true;
	name: string;
	fullPath: string;
	createReader(): { readEntries(ok: (entries: FakeEntry[]) => void, err?: (e: unknown) => void): void };
	/** テスト用: createReader() が呼ばれた回数。 */
	readonly readerCalls: number;
}

export interface FakeOtherEntry {
	isFile: false;
	isDirectory: false;
	name: string;
	fullPath: string;
}

export type FakeEntry = FakeFileEntry | FakeDirEntry | FakeOtherEntry;

const later = (fn: () => void) => setTimeout(fn, 0);

export interface FileOptions {
	unreadable?: boolean;
	/** 中身を作らずに大きさだけを持つ File(上限の確かめ用)。slice は小さな Blob を返す。 */
	fakeSize?: number;
	wholeReadForbidden?: boolean;
	type?: string;
}

export function fileEntry(name: string, content: string | Uint8Array = '', opts: FileOptions = {}): FakeFileEntry {
	let blob = new File([content as BlobPart], name, { type: opts.type ?? '' });
	if (opts.fakeSize !== undefined) {
		const size = opts.fakeSize;
		const sliced: Blob[] = [];
		blob = Object.create(blob, {
			size: { value: size },
			name: { value: name },
			type: { value: opts.type ?? '' },
			lastModified: { value: 0 },
			webkitRelativePath: { value: '' },
			slice: {
				value: (start = 0, end = size) => {
					const b = new Blob([new Uint8Array(Math.max(0, Math.min(end, size) - start))]);
					sliced.push(b);
					return b;
				}
			},
			arrayBuffer: { value: () => Promise.reject(new Error('fixture: a fake-size file cannot be read whole')) },
			text: { value: () => Promise.reject(new Error('fixture: a fake-size file cannot be read whole')) }
		}) as File;
	}
	if (opts.wholeReadForbidden) {
		for (const key of ['arrayBuffer', 'text', 'stream'] as const) {
			Object.defineProperty(blob, key, {
				value: () => {
					throw new Error(`fixture: the whole file was read with ${key}() (read it in slices)`);
				}
			});
		}
	}
	let fileCalls = 0;
	return {
		isFile: true,
		isDirectory: false,
		name,
		fullPath: `/${name}`,
		blob,
		get fileCalls() {
			return fileCalls;
		},
		file(ok, err) {
			fileCalls++;
			later(() => (opts.unreadable ? err?.(new DOMException('The file could not be read.', 'NotReadableError')) : ok(blob)));
		}
	};
}

export function dirEntry(name: string, children: FakeEntry[], opts: { unreadable?: boolean; batch?: number } = {}): FakeDirEntry {
	const batch = opts.batch ?? 2;
	let readerCalls = 0;
	return {
		isFile: false,
		isDirectory: true,
		name,
		fullPath: `/${name}`,
		get readerCalls() {
			return readerCalls;
		},
		createReader() {
			readerCalls++;
			let at = 0;
			return {
				readEntries(ok, err) {
					if (opts.unreadable) {
						later(() => err?.(new DOMException('The folder could not be read.', 'NotReadableError')));
						return;
					}
					const part = children.slice(at, at + batch);
					at += part.length;
					later(() => ok(part));
				}
			};
		}
	};
}

/** シンボリックリンクに当たるもの(ファイルでもフォルダでもない)。 */
export function linkEntry(name: string): FakeOtherEntry {
	return { isFile: false, isDirectory: false, name, fullPath: `/${name}` };
}

export interface FakeItem {
	kind: string;
	type: string;
	webkitGetAsEntry(): FakeEntry | null;
	getAsFile(): File | null;
}

export interface FakeItemList extends ArrayLike<FakeItem> {
	alive: boolean;
	/** テスト用: webkitGetAsEntry() が呼ばれた回数(全部の item の合計)。 */
	readonly entryCalls: number;
	[Symbol.iterator](): Iterator<FakeItem>;
}

/**
 * DataTransferItemList と同じ形。`null` は webkitGetAsEntry() が null を返す item、`'throws'` は投げる item、
 * `{ string: … }` は kind が 'string' の item(Finder のドラッグに付く URL など。数えない)。
 */
export function itemsOf(entries: Array<FakeEntry | null | 'throws' | { string: string }>): FakeItemList {
	let entryCalls = 0;
	const list = {
		alive: true,
		length: entries.length,
		get entryCalls() {
			return entryCalls;
		},
		[Symbol.iterator]: function* () {
			for (let i = 0; i < entries.length; i++) yield (list as unknown as FakeItem[])[i];
		}
	} as unknown as FakeItemList & Record<number, FakeItem>;
	entries.forEach((e, i) => {
		const isString = e !== null && typeof e === 'object' && 'string' in e;
		(list as Record<number, FakeItem>)[i] = {
			kind: isString ? 'string' : 'file',
			type: isString ? 'text/uri-list' : '',
			webkitGetAsEntry() {
				entryCalls++;
				if (isString) return null;
				if (!list.alive) return null;
				if (e === 'throws') throw new Error('fixture: webkitGetAsEntry threw');
				return e as FakeEntry | null;
			},
			getAsFile() {
				if (!list.alive || isString || e === null || e === 'throws') return null;
				return (e as FakeEntry).isFile ? (e as FakeFileEntry).blob : null;
			}
		};
	});
	return list;
}

/** `itemsOf` の item のうち、ファイルの File(DataTransfer.files の代わり)。 */
export function filesOf(entries: Array<FakeEntry | null | 'throws' | { string: string }>): File[] {
	return entries.flatMap((e) => (e && typeof e === 'object' && 'isFile' in e && e.isFile ? [e.blob] : []));
}
