/**
 * 要件100(動画と音声のビューアで再生速度を変えられる)— 音声のビューアの配線テスト(JSDOM・component プロジェクト)。
 * 正本: docs/requirements/req-100.md(main)。動画は VideoViewer.playback-speed.wiring.test.ts(判定の形は同じ)。
 *
 * ## 判定するもの
 * - AC-100-2(ボタンとメニュー): 右の組(`.controls-right`)のボタンは「波形のズームの 3 つ・速度・消音」の順
 *   (要件105 で改めた: 前は「速度・消音」の 2 つ。2026-12-11 由谷承認)。速度のボタン
 *   (`button.speed-button`)の名前に `Speed` と今の速度(`1×`)・中身 `.speed-value`・`#i-chev-d`・`.control-label`
 *   (`Speed`)・title `Playback Speed (Shift + . / Shift + ,)`・`aria-haspopup="menu"`・`aria-expanded`。押すと
 *   `role="menu"`(`.speed-menu`)と 7 つの `menuitemradio`(`0.5×` … `2×`)、今の速度だけ `aria-checked="true"`、
 *   今の速度の項目にフォーカス。選ぶと `<audio>` の `playbackRate` がその値・メニューが閉じる・ボタンの文字が変わる。
 *   ↑/↓・Enter で選べる。Escape・外の pointerdown で変えずに閉じる。メニューの中の Space は再生へ伝わらない
 * - AC-100-3(強調): x1 で `speed-changed` が無く、x1 以外で付く
 * - AC-100-4(キー): プレーヤー(role="application")で `>` が 1 段上・`<` が 1 段下(preventDefault)・端で止まる・
 *   Command・Control・Option 付きは取らない(preventDefault もしない)。`>` `<` は再生も位置も動かさない。
 *   Space・←/→ は今までどおり(←/→ の秒送りは AudioViewer.wiring.test.ts が見る。ここでは `>` のあとも効くことだけ)
 * - AC-100-5(再生への当て方): `preservesPitch` が true。再生中に変えても pause を呼ばない・paused は false のまま。
 *   止まっているときに変えたら `playbackRate`・`defaultPlaybackRate` がその値で、Play のあとも残る
 * - AC-100-6(覚え方): `src` が変わって `<audio>` が作り直されても(`{#key src}`。+page は AudioViewer を `{#key}`
 *   で囲まないので、同じ部品のまま読み込み直しの effect が走る)新しい要素に当て直す・`loadedmetadata` のあとも
 *   当て直す・タブの切り替え(親が display: none → 戻る)で保つ・新しく描いた部品は x1・localStorage にも設定の
 *   保存(invoke)にも書かない
 *
 * - 周回2(4 つのレビューの指摘の決定・2026-12-10):
 *   - AC-100-6: 同じタブで別のファイルを開くと(how='replace'=同じ部品のまま `uri` と `src` が変わる)x1 に戻る
 *     (ボタン `1×`・`speed-changed` なし・新しい要素の playbackRate / defaultPlaybackRate が 1)。開いていたメニューは閉じる。
 *     別のファイルへ移ったあとも、そのファイルの読み直し(同じ uri・版数だけ違う src)では保ち、もう一度 uri が変われば x1
 *   - AC-100-2: メニューの項目で Tab / Shift + Tab を押すと、keydown の中で(同期で)速度のボタンへフォーカスを戻し、
 *     preventDefault はせず(既定の Tab の移動は止めない)、メニューが閉じ、フォーカスはプレーヤーの中に残る(body に落ちない)
 *   - 赤の理由(実装前): uri の変化で速度を戻さない・メニューを閉じない/Tab の枝で速度のボタンへフォーカスを戻さない
 *
 * ## スタブ(AudioViewer.wiring.test.ts の家風)
 * - $lib/ipc の invoke → null・ResizeObserver 即発火版・clientWidth=320・getContext null・fetch 失敗
 * - rAF は積むだけで回さない(再生中の rAF ループを止める)
 * - HTMLMediaElement.prototype.play / pause を spy。paused / currentTime / duration は要素に getter を被せる
 * - メニューの操作は @testing-library/user-event、プレーヤーのキーは fireEvent
 *
 * ## 実装前の見立て(赤の理由)
 * 速度のボタンもメニューも無い・`>` `<` を取らない・`preservesPitch` を書かない。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import AudioViewer from './AudioViewer.svelte';
import { invoke } from '$lib/ipc';

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async () => null),
}));

class ImmediateResizeObserver {
	#callback: (entries: { target: Element }[], observer: unknown) => void;
	constructor(callback: (entries: { target: Element }[], observer: unknown) => void) {
		this.#callback = callback;
	}
	observe(target: Element): void {
		queueMicrotask(() => this.#callback([{ target }], this));
	}
	unobserve(): void {}
	disconnect(): void {}
}

const PROPS = {
	uri: 'file:///Users/a/music/take.wav',
	src: 'vellis-asset://local/Users/a/music/take.wav',
};
/** 同じファイルがディスク上で書き換わった(版数が変わった)= src が別の文字列 → `{#key src}` で作り直し。 */
const NEXT_PROPS = {
	uri: 'file:///Users/a/music/take.wav',
	src: 'vellis-asset://local/Users/a/music/take.wav?v=2',
};

/** 同じタブで別の音声を開いた(how='replace'=同じ部品のまま uri と src が変わる)。 */
const OTHER_PROPS = {
	uri: 'file:///Users/a/music/other.wav',
	src: 'vellis-asset://local/Users/a/music/other.wav',
};
/** 別の音声がディスク上で書き換わった(同じ uri のまま版数だけ変わる)。 */
const OTHER_NEXT_PROPS = {
	uri: 'file:///Users/a/music/other.wav',
	src: 'vellis-asset://local/Users/a/music/other.wav?v=2',
};

const SPEED_TEXTS = ['0.5×', '0.75×', '1×', '1.25×', '1.5×', '1.75×', '2×'];
const SPEED_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const SPEED_TITLE = 'Playback Speed (Shift + . / Shift + ,)';

async function flushTasks(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
	await new Promise((resolve) => setTimeout(resolve, 0));
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const audioElement = () => document.querySelector('audio') as HTMLAudioElement | null;
const controlsRight = () => document.querySelector('.controls-right') as HTMLElement | null;
const speedButton = () => document.querySelector('.controls-right button.speed-button') as HTMLButtonElement | null;
const speedValue = () => norm(speedButton()?.querySelector('.speed-value')?.textContent);
const speedMenu = () => screen.queryByRole('menu');
const menuItems = () => {
	const menu = speedMenu();
	return menu ? within(menu).getAllByRole('menuitemradio') : [];
};
const itemText = (el: Element) => norm(el.textContent);
const menuItem = (text: string) => menuItems().find((el) => itemText(el) === text) ?? null;
const checkedTexts = () => menuItems().filter((el) => el.getAttribute('aria-checked') === 'true').map(itemText);
const pane = () => document.querySelector('[role="application"]') as HTMLElement;
/** 右の組のボタン(メニューの項目は除く)。メニューが閉じていれば、波形のズームの 3 つ・速度・消音(要件105)。 */
const rightGroupButtons = () =>
	Array.from(controlsRight()?.querySelectorAll('button') ?? []).filter((b) => !b.closest('[role="menu"]'));
const muteButton = () => rightGroupButtons().find((b) => /^Mute(d)?$/.test(norm(b.textContent))) ?? null;

let playSpy: ReturnType<typeof vi.fn>;
let pauseSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
	vi.mocked(invoke).mockReset();
	vi.mocked(invoke).mockResolvedValue(null);
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		}),
	);
	vi.stubGlobal(
		'requestAnimationFrame',
		vi.fn(() => 1),
	);
	vi.stubGlobal(
		'cancelAnimationFrame',
		vi.fn(() => undefined),
	);
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
	playSpy = vi.fn(async () => undefined);
	pauseSpy = vi.fn(() => undefined);
	vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(playSpy as unknown as HTMLMediaElement['play']);
	vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pauseSpy as unknown as HTMLMediaElement['pause']);
	Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
		configurable: true,
		get: () => 320,
	});
	try {
		localStorage.clear();
	} catch {
		// storage の無い環境では保存の判定だけが空振る(spy で見るので害はない)
	}
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

/** jsdom の <audio> に再生状態を被せる(AudioViewer.wiring.test.ts の stubMedia と同じ形)。 */
function stubMedia(el: HTMLAudioElement, duration = 300) {
	let time = 30;
	let paused = true;
	const assigned: number[] = [];
	Object.defineProperty(el, 'currentTime', {
		configurable: true,
		get: () => time,
		set: (value: number) => {
			assigned.push(value);
			time = value;
		},
	});
	Object.defineProperty(el, 'paused', { configurable: true, get: () => paused });
	Object.defineProperty(el, 'duration', { configurable: true, get: () => duration });
	return {
		assigned,
		get time() {
			return time;
		},
		setPaused(value: boolean) {
			paused = value;
		},
	};
}

async function renderInline() {
	const utils = render(AudioViewer, { props: PROPS });
	const el = audioElement();
	expect(el, 'inline の <audio> がマウントで居ること').not.toBeNull();
	const audio = el as HTMLAudioElement;
	const media = stubMedia(audio);
	await fireEvent(audio, new Event('loadedmetadata'));
	await fireEvent(audio, new Event('durationchange'));
	await flushTasks();
	media.assigned.length = 0;
	return { ...utils, audio, media };
}

async function openMenu(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
	const button = speedButton();
	expect(button, '右の組に速度のボタン(button.speed-button)があること').not.toBeNull();
	await user.click(button as HTMLButtonElement);
	await tick();
	const menu = speedMenu();
	expect(menu, '速度のボタンを押すと role="menu" が出ること').not.toBeNull();
	return menu as HTMLElement;
}

async function chooseSpeed(user: ReturnType<typeof userEvent.setup>, text: string): Promise<void> {
	await openMenu(user);
	const item = menuItem(text);
	expect(item, `メニューに ${text} の項目があること`).not.toBeNull();
	await user.click(item as HTMLElement);
	await tick();
	await flushTasks();
}

describe('AC-100-2 速度のボタン(音声): 置き場・名前・中身', () => {
	it('右の組のボタンは「ズームの 3 つ・速度・消音」の順で、速度のボタンが消音のすぐ左にある', async () => {
		await renderInline();
		expect(controlsRight(), '右の組(.controls-right)があること').not.toBeNull();
		const buttons = rightGroupButtons();
		const speed = speedButton();
		const mute = muteButton();
		expect(speed, '速度のボタン(button.speed-button)が右の組にあること').not.toBeNull();
		expect(mute, '消音のボタンが右の組にあること').not.toBeNull();
		expect(buttons.indexOf(speed as HTMLButtonElement), '速度のボタンは消音のすぐ左').toBe(
			buttons.indexOf(mute as HTMLButtonElement) - 1,
		);
		// 要件105 で改めた(2026-12-11 由谷承認・req-105.md「要件側更新の承認」の 2): 右の組に波形のズームの 3 つが入り、2 つ → 5 つ。
		// 「速度は消音のすぐ左」(上の判定)は変えない。足した 3 つがズームのボタンで、速度の左に並ぶことまで見る。
		expect(buttons, '右の組のボタンはズームの 3 つ・速度・消音の 5 つ').toHaveLength(5);
		expect(
			buttons.slice(0, 3).map((b) => b.getAttribute('aria-label')),
			'速度の左の 3 つは波形のズーム(Zoom In・Zoom Out・Reset)',
		).toEqual(['Zoom In Waveform', 'Zoom Out Waveform', 'Reset Waveform Zoom']);
		expect(buttons.indexOf(speed as HTMLButtonElement), '速度のボタンはズームの 3 つのすぐ右').toBe(3);
	});

	it('名前に Speed と今の速度(1×)を含むボタンが、ビューアの中にちょうど 1 つある', async () => {
		await renderInline();
		const named = screen.getAllByRole('button', { name: /Speed/ });
		expect(named, '名前に Speed を含むボタンは 1 つ').toHaveLength(1);
		expect(named[0]).toBe(speedButton());
		expect(named[0]!.textContent ?? '').toContain('1×');
		expect(screen.getByRole('button', { name: /1×/ })).toBe(speedButton());
	});

	it('中身は .speed-value(1×)・▾ のアイコン(#i-chev-d)・.control-label(Speed)', async () => {
		await renderInline();
		const button = speedButton() as HTMLButtonElement;
		expect(speedValue()).toBe('1×');
		const hrefs = Array.from(button.querySelectorAll('use')).map((u) => u.getAttribute('href'));
		expect(hrefs).toContain('#i-chev-d');
		expect(norm(button.querySelector('.control-label')?.textContent)).toBe('Speed');
	});

	it('title は Playback Speed (Shift + . / Shift + ,)・aria-haspopup="menu"・閉じているとき aria-expanded は true でない', async () => {
		await renderInline();
		const button = speedButton() as HTMLButtonElement;
		expect(button.getAttribute('title')).toBe(SPEED_TITLE);
		expect(button.getAttribute('aria-haspopup')).toBe('menu');
		expect(button.getAttribute('aria-expanded')).not.toBe('true');
		expect(speedMenu()).toBeNull();
	});

	it('プレーヤーの aria-label(キーの説明)は今のまま(速度のキーを足していない)', async () => {
		await renderInline();
		expect(pane().getAttribute('aria-label')).toBe(
			'Audio player (take.wav). Space to play/pause, ←/→ to seek 5 s, Shift+←/→ to seek 1 s',
		);
	});
});

describe('AC-100-2 速度のメニュー(音声): 開く・選ぶ・閉じる', () => {
	it('押すとメニューが出て、7 つの項目が 0.5× … 2× の順に並び、今の速度(1×)だけに印が付き、そこへフォーカスが移る', async () => {
		await renderInline();
		const user = userEvent.setup();
		const menu = await openMenu(user);
		expect(menu.classList.contains('speed-menu')).toBe(true);
		expect(speedButton()?.getAttribute('aria-expanded')).toBe('true');
		const items = menuItems();
		expect(items.map(itemText)).toEqual(SPEED_TEXTS);
		for (const item of items) {
			expect(item.tagName).toBe('BUTTON');
			expect(['true', 'false']).toContain(item.getAttribute('aria-checked'));
		}
		expect(checkedTexts()).toEqual(['1×']);
		await vi.waitFor(() => {
			expect(document.activeElement).toBe(menuItem('1×'));
		});
	});

	it.each(SPEED_TEXTS.map((text, i) => [text, SPEED_RATES[i]!] as const))(
		'項目 %s を選ぶと <audio> の playbackRate が %s・メニューが閉じる・ボタンの文字がその表示・開き直すとその項目だけに印',
		async (text, rate) => {
			const { audio } = await renderInline();
			const user = userEvent.setup();
			await chooseSpeed(user, text);
			expect(audio.playbackRate).toBe(rate);
			expect(speedMenu()).toBeNull();
			expect(speedButton()?.getAttribute('aria-expanded')).not.toBe('true');
			expect(speedValue()).toBe(text);
			await openMenu(user);
			expect(checkedTexts()).toEqual([text]);
		},
	);

	it('↑/↓ で項目のフォーカスが動き(動かすだけでは変わらない)、Enter で選べる', async () => {
		const { audio } = await renderInline();
		const user = userEvent.setup();
		await openMenu(user);
		await vi.waitFor(() => expect(document.activeElement).toBe(menuItem('1×')));
		await user.keyboard('{ArrowUp}');
		await tick();
		expect(document.activeElement, '↑ で 1 つ上(0.75×)へ').toBe(menuItem('0.75×'));
		await user.keyboard('{ArrowUp}');
		await tick();
		expect(document.activeElement, '↑ でもう 1 つ上(0.5×)へ').toBe(menuItem('0.5×'));
		await user.keyboard('{ArrowDown}');
		await tick();
		expect(document.activeElement, '↓ で 1 つ下(0.75×)へ').toBe(menuItem('0.75×'));
		expect(audio.playbackRate).toBe(1);
		await user.keyboard('{Enter}');
		await tick();
		await flushTasks();
		expect(audio.playbackRate).toBe(0.75);
		expect(speedMenu()).toBeNull();
		expect(speedValue()).toBe('0.75×');
	});

	it('Escape で、速度を変えずに閉じる', async () => {
		const { audio } = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '1.5×');
		await openMenu(user);
		await vi.waitFor(() => expect(document.activeElement).toBe(menuItem('1.5×')));
		await user.keyboard('{ArrowDown}');
		await tick();
		await user.keyboard('{Escape}');
		await tick();
		await flushTasks();
		expect(speedMenu()).toBeNull();
		expect(audio.playbackRate).toBe(1.5);
		expect(speedValue()).toBe('1.5×');
	});

	it.each([
		['Tab', false],
		['Shift + Tab', true],
	] as const)(
		'メニューの項目で %s を押すと、keydown の中で速度のボタンへフォーカスを戻し(同期)、既定の移動は止めず、メニューが閉じ、フォーカスはプレーヤーの中に残る',
		async (_label, shiftKey) => {
			const { audio } = await renderInline();
			const user = userEvent.setup();
			await chooseSpeed(user, '1.5×');
			await openMenu(user);
			await vi.waitFor(() => expect(document.activeElement).toBe(menuItem('1.5×')));
			await user.keyboard('{ArrowDown}');
			await tick();
			const focused = document.activeElement as HTMLElement;
			expect(focused, '前提: ↓ で 1.75× の項目にフォーカス').toBe(menuItem('1.75×'));
			// jsdom は既定の Tab の移動をしないので、keydown を直に送り、その直後(Svelte の DOM の更新の前)のフォーカスを見る。
			const notPrevented = focused.dispatchEvent(
				new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey, bubbles: true, cancelable: true }),
			);
			expect(document.activeElement, 'keydown の直後(同期)にフォーカスが速度のボタンにあること').toBe(speedButton());
			expect(notPrevented, '既定の Tab の移動は止めない(preventDefault しない)').toBe(true);
			await tick();
			await flushTasks();
			expect(speedMenu(), 'Tab でメニューが閉じる').toBeNull();
			expect(speedButton()?.getAttribute('aria-expanded')).not.toBe('true');
			expect(document.activeElement, 'フォーカスが body に落ちない').not.toBe(document.body);
			expect(pane().contains(document.activeElement), 'フォーカスはプレーヤー(aria-label を持つ外側の要素)の中').toBe(true);
			expect(audio.playbackRate, 'Tab では速度を変えない(フォーカスのあった 1.75× を選ばない)').toBe(1.5);
			expect(speedValue()).toBe('1.5×');
			expect(playSpy, 'Tab はプレーヤーのキーへ伝わらない').not.toHaveBeenCalled();
		},
	);

	it('メニューとボタンの外の pointerdown で、速度を変えずに閉じる', async () => {
		const { audio } = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '1.75×');
		await openMenu(user);
		await vi.waitFor(() => expect(document.activeElement).toBe(menuItem('1.75×')));
		await user.keyboard('{ArrowUp}');
		await tick();
		const outside = document.querySelector('.audio-time') as HTMLElement;
		expect(outside).not.toBeNull();
		await fireEvent.pointerDown(outside);
		await tick();
		await flushTasks();
		expect(speedMenu()).toBeNull();
		expect(audio.playbackRate).toBe(1.75);
		expect(speedValue()).toBe('1.75×');
	});

	it('メニューの中の Space はプレーヤーの Space(再生)へ伝わらない', async () => {
		await renderInline();
		const user = userEvent.setup();
		await openMenu(user);
		await vi.waitFor(() => expect(document.activeElement).toBe(menuItem('1×')));
		await user.keyboard(' ');
		await tick();
		await flushTasks();
		expect(playSpy).not.toHaveBeenCalled();
		expect(pauseSpy).not.toHaveBeenCalled();
	});

	it('メニューの中の ↑/↓・Enter・Escape もプレーヤーへ伝わらない(位置が動かない)', async () => {
		const { audio, media } = await renderInline();
		const user = userEvent.setup();
		await openMenu(user);
		await vi.waitFor(() => expect(document.activeElement).toBe(menuItem('1×')));
		await user.keyboard('{ArrowDown}{ArrowUp}{Escape}');
		await openMenu(user);
		await vi.waitFor(() => expect(document.activeElement).toBe(menuItem('1×')));
		await user.keyboard('{ArrowDown}{Enter}');
		await tick();
		await flushTasks();
		expect(playSpy).not.toHaveBeenCalled();
		expect(media.assigned).toEqual([]);
		expect(audio.playbackRate).toBe(1.25);
	});
});

describe('AC-100-3 強調(音声): x1 以外のときだけ speed-changed', () => {
	it('x1 では speed-changed が無く、x1 以外で付き、x1 に戻すと外れる', async () => {
		await renderInline();
		const user = userEvent.setup();
		expect(speedButton()?.classList.contains('speed-changed')).toBe(false);
		for (const text of ['0.5×', '0.75×', '1.25×', '1.5×', '1.75×', '2×']) {
			await chooseSpeed(user, text);
			expect(speedButton()?.classList.contains('speed-changed'), `${text} では付く`).toBe(true);
		}
		await chooseSpeed(user, '1×');
		expect(speedButton()?.classList.contains('speed-changed')).toBe(false);
	});
});

describe('AC-100-4 キー(音声): > で 1 段上・< で 1 段下・端で止まる・修飾キー付きは取らない', () => {
	it('> で 1 段上がり(preventDefault)、< で 1 段下がる', async () => {
		const { audio } = await renderInline();
		expect(await fireEvent.keyDown(pane(), { key: '>', shiftKey: true })).toBe(false);
		expect(audio.playbackRate).toBe(1.25);
		expect(speedValue()).toBe('1.25×');
		expect(await fireEvent.keyDown(pane(), { key: '<', shiftKey: true })).toBe(false);
		expect(audio.playbackRate).toBe(1);
		await fireEvent.keyDown(pane(), { key: '<', shiftKey: true });
		expect(audio.playbackRate).toBe(0.75);
	});

	it('x2 で > を押しても x2 のまま、x0.5 で < を押しても x0.5 のまま(回らない)', async () => {
		const { audio } = await renderInline();
		const ups: number[] = [];
		for (let i = 0; i < 6; i++) {
			await fireEvent.keyDown(pane(), { key: '>', shiftKey: true });
			ups.push(audio.playbackRate);
		}
		expect(ups).toEqual([1.25, 1.5, 1.75, 2, 2, 2]);
		const downs: number[] = [];
		for (let i = 0; i < 8; i++) {
			await fireEvent.keyDown(pane(), { key: '<', shiftKey: true });
			downs.push(audio.playbackRate);
		}
		expect(downs).toEqual([1.75, 1.5, 1.25, 1, 0.75, 0.5, 0.5, 0.5]);
		expect(speedValue()).toBe('0.5×');
	});

	it.each([
		['Command', { metaKey: true }],
		['Control', { ctrlKey: true }],
		['Option', { altKey: true }],
	] as const)('%s の付いた > と < は取らない(速度は変わらず、preventDefault もされない)', async (_label, mods) => {
		const { audio } = await renderInline();
		expect(await fireEvent.keyDown(pane(), { key: '>', shiftKey: true, ...mods })).toBe(true);
		expect(await fireEvent.keyDown(pane(), { key: '<', shiftKey: true, ...mods })).toBe(true);
		expect(audio.playbackRate).toBe(1);
		expect(speedValue()).toBe('1×');
	});

	it('> と < は再生(play / pause)も位置(currentTime)も動かさない', async () => {
		const { audio, media } = await renderInline();
		await fireEvent.keyDown(pane(), { key: '>', shiftKey: true });
		await fireEvent.keyDown(pane(), { key: '>', shiftKey: true });
		await fireEvent.keyDown(pane(), { key: '<', shiftKey: true });
		await flushTasks();
		expect(audio.playbackRate).toBe(1.25);
		expect(playSpy).not.toHaveBeenCalled();
		expect(pauseSpy).not.toHaveBeenCalled();
		expect(media.assigned).toEqual([]);
		expect(media.time).toBe(30);
	});

	it('Space・→ は今までどおり(速度のキーのあとも、再生と 5 秒送りが効く)', async () => {
		const { media } = await renderInline();
		await fireEvent.keyDown(pane(), { key: '>', shiftKey: true });
		await fireEvent.keyDown(pane(), { key: ' ' });
		expect(playSpy).toHaveBeenCalledTimes(1);
		await fireEvent.keyDown(pane(), { key: 'ArrowRight' });
		expect(media.time).toBeCloseTo(35);
	});

	it('プレーヤーの中のボタン(速度のボタン)にフォーカスがあっても > が効く', async () => {
		const { audio } = await renderInline();
		const button = speedButton() as HTMLButtonElement;
		button.focus();
		await fireEvent.keyDown(button, { key: '>', shiftKey: true });
		expect(audio.playbackRate).toBe(1.25);
	});
});

describe('AC-100-5 再生への当て方(音声)', () => {
	it('<audio> の preservesPitch が true(音の高さを保つことを明示する)', async () => {
		const { audio } = await renderInline();
		expect((audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch).toBe(true);
	});

	it('再生中に速度を変えても止まらない(pause を呼ばず paused は false のまま)', async () => {
		const { audio, media } = await renderInline();
		media.setPaused(false);
		await fireEvent(audio, new Event('play'));
		await flushTasks();
		const user = userEvent.setup();
		await chooseSpeed(user, '2×');
		expect(audio.playbackRate).toBe(2);
		expect(pauseSpy).not.toHaveBeenCalled();
		expect(audio.paused).toBe(false);
		await fireEvent.keyDown(pane(), { key: '<', shiftKey: true });
		expect(audio.playbackRate).toBe(1.75);
		expect(pauseSpy).not.toHaveBeenCalled();
		expect(audio.paused).toBe(false);
	});

	it('止まっているときに変えたら、playbackRate と defaultPlaybackRate がその値で、Play のあとも残る', async () => {
		const { audio, media } = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '1.25×');
		expect(audio.playbackRate).toBe(1.25);
		expect(audio.defaultPlaybackRate).toBe(1.25);
		await fireEvent.keyDown(pane(), { key: ' ' });
		expect(playSpy).toHaveBeenCalledTimes(1);
		media.setPaused(false);
		await fireEvent(audio, new Event('play'));
		await flushTasks();
		expect(audio.playbackRate).toBe(1.25);
		expect(audio.defaultPlaybackRate).toBe(1.25);
	});
});

describe('AC-100-6 覚え方(音声)', () => {
	it('src が変わって <audio> が作り直されても、新しい要素に選んだ速度を当てる(loadedmetadata の前後とも)', async () => {
		const { rerender, audio } = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '1.5×');
		await rerender(NEXT_PROPS);
		await flushTasks();
		const next = audioElement() as HTMLAudioElement;
		expect(next).not.toBeNull();
		expect(next, '{#key src} で要素が作り直されること(前提)').not.toBe(audio);
		expect(next.playbackRate).toBe(1.5);
		expect(next.defaultPlaybackRate).toBe(1.5);
		expect((next as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch).toBe(true);
		await fireEvent(next, new Event('loadedmetadata'));
		await flushTasks();
		expect(next.playbackRate).toBe(1.5);
		expect(speedValue(), '読み込み直し(再生状態を捨てる effect)でも速度の表示は保つ').toBe('1.5×');
	});

	it('load で既定へ戻った要素にも、loadedmetadata で当て直す', async () => {
		const { audio } = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '0.5×');
		audio.defaultPlaybackRate = 1;
		audio.playbackRate = 1;
		await fireEvent(audio, new Event('loadedmetadata'));
		await flushTasks();
		expect(audio.playbackRate).toBe(0.5);
		expect(speedValue()).toBe('0.5×');
	});

	it('タブの切り替え(部品の親が display: none → 戻る)で速度を保つ', async () => {
		const { container, audio } = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '1.75×');
		container.style.display = 'none';
		await tick();
		await flushTasks();
		container.style.display = '';
		await tick();
		await flushTasks();
		expect(audioElement()).toBe(audio);
		expect(audio.playbackRate).toBe(1.75);
		expect(speedValue()).toBe('1.75×');
	});

	it('新しく描いた部品(新しく開いたファイル)は x1 から', async () => {
		const first = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '2×');
		expect(first.audio.playbackRate).toBe(2);
		cleanup();

		const second = await renderInline();
		expect(speedButton()).not.toBeNull();
		expect(speedValue()).toBe('1×');
		expect(second.audio.playbackRate).toBe(1);
		expect(speedButton()?.classList.contains('speed-changed')).toBe(false);
	});

	it('速度を変えても localStorage にも設定の保存(invoke)にも書かない', async () => {
		await renderInline();
		const setItem = vi.spyOn(Storage.prototype, 'setItem');
		vi.mocked(invoke).mockClear();
		const user = userEvent.setup();
		await chooseSpeed(user, '1.5×');
		await fireEvent.keyDown(pane(), { key: '>', shiftKey: true });
		await fireEvent.keyDown(pane(), { key: '<', shiftKey: true });
		await chooseSpeed(user, '0.5×');
		await flushTasks();
		expect(speedValue()).toBe('0.5×');
		expect(setItem.mock.calls).toEqual([]);
		const speedish = /(speed|rate|playback|setting|config|pref|save|store|write)/i;
		const writes = vi
			.mocked(invoke)
			.mock.calls.filter(([command, args]) => speedish.test(String(command)) || /(0\.5|1\.5|1\.75|speed|rate)/.test(JSON.stringify(args ?? null)));
		expect(writes).toEqual([]);
	});

	// ── 周回2(reviewer の差し戻し・/code-review の指摘1 の決定): 同じタブで別のファイルを開くと(how='replace'。ビューアは
	//    同じインスタンスのまま `uri` と `src` が変わる)x1 に戻す。開いていればメニューも閉じる。同じ `uri` のまま src の
	//    版数が変わる読み直し・同じ src の開き直し・`{#key videoGeneration}` の作り直しでは保つ(上の件と rebuild のテスト)。

	it('同じタブで別のファイルを開くと(同じ部品のまま uri と src が変わる)x1 に戻る: ボタンは 1×・speed-changed なし・新しい要素の playbackRate と defaultPlaybackRate は 1', async () => {
		const { rerender, audio } = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '2×');
		expect(audio.playbackRate, '前提: 2× にした').toBe(2);
		expect(speedButton()?.classList.contains('speed-changed')).toBe(true);

		await rerender(OTHER_PROPS);
		await tick();
		await flushTasks();
		const next = audioElement() as HTMLAudioElement;
		expect(next, '別のファイルの要素が居ること').not.toBeNull();
		expect(next, '前提: src が変わったので要素は作り直される').not.toBe(audio);
		expect(speedValue(), '別のファイルはボタンが 1×').toBe('1×');
		expect(speedButton()?.classList.contains('speed-changed'), '別のファイルは強調しない').toBe(false);
		expect(next.playbackRate, '新しい要素の playbackRate は 1').toBe(1);
		expect(next.defaultPlaybackRate, '新しい要素の defaultPlaybackRate は 1').toBe(1);
		expect((next as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch).toBe(true);
		await fireEvent(next, new Event('loadedmetadata'));
		await flushTasks();
		expect(next.playbackRate, 'loadedmetadata のあとも 1').toBe(1);
		expect(next.defaultPlaybackRate).toBe(1);
		expect(speedValue()).toBe('1×');
		await openMenu(user);
		expect(checkedTexts(), 'メニューの印も 1×').toEqual(['1×']);
	});

	it('> のキーで変えたあとでも、別のファイルを開くと x1 に戻る', async () => {
		const { rerender } = await renderInline();
		await fireEvent.keyDown(pane(), { key: '>', shiftKey: true });
		await fireEvent.keyDown(pane(), { key: '>', shiftKey: true });
		expect(speedValue(), '前提: 1.5× にした').toBe('1.5×');
		await rerender(OTHER_PROPS);
		await tick();
		await flushTasks();
		expect(speedValue()).toBe('1×');
		expect((audioElement() as HTMLAudioElement).playbackRate).toBe(1);
		// 戻したあとも > で 1 段上がる(1× から数える)。
		await fireEvent.keyDown(pane(), { key: '>', shiftKey: true });
		expect(speedValue(), 'x1 から 1 段上=1.25×').toBe('1.25×');
		expect((audioElement() as HTMLAudioElement).playbackRate).toBe(1.25);
	});

	it('速度のメニューを開いたまま別のファイルを開くと、メニューが閉じて x1 になる', async () => {
		const { rerender } = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '0.75×');
		await openMenu(user);
		expect(speedButton()?.getAttribute('aria-expanded'), '前提: 開いている').toBe('true');

		await rerender(OTHER_PROPS);
		await tick();
		await flushTasks();
		expect(speedMenu(), '別のファイルを開くとメニューが閉じる').toBeNull();
		expect(speedButton()?.getAttribute('aria-expanded')).not.toBe('true');
		expect(speedValue()).toBe('1×');
		expect((audioElement() as HTMLAudioElement).playbackRate).toBe(1);
	});

	it('別のファイルへ移ったあとも、そのファイルの読み直し(同じ uri で版数だけ違う src)では保ち、また別のファイル(前のファイルへ戻るのも含む)を開くと x1', async () => {
		const { rerender } = await renderInline();
		const user = userEvent.setup();
		await chooseSpeed(user, '2×');
		await rerender(OTHER_PROPS);
		await tick();
		await flushTasks();
		expect(speedValue(), '別のファイルで x1').toBe('1×');

		await chooseSpeed(user, '0.75×');
		const before = audioElement() as HTMLAudioElement;
		expect(before.playbackRate).toBe(0.75);
		await rerender(OTHER_NEXT_PROPS);
		await tick();
		await flushTasks();
		const reloaded = audioElement() as HTMLAudioElement;
		expect(reloaded, '前提: 版数が変わって要素が作り直される').not.toBe(before);
		expect(speedValue(), '同じ uri の読み直しでは保つ').toBe('0.75×');
		expect(reloaded.playbackRate).toBe(0.75);
		expect(reloaded.defaultPlaybackRate).toBe(0.75);

		await rerender(PROPS);
		await tick();
		await flushTasks();
		expect(speedValue(), '前のファイルへ戻る(uri が変わる)と x1').toBe('1×');
		expect((audioElement() as HTMLAudioElement).playbackRate).toBe(1);
		expect((audioElement() as HTMLAudioElement).defaultPlaybackRate).toBe(1);
	});

});
