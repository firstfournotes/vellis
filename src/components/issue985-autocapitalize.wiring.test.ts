/**
 * Issue #985 の受け入れテスト — 残りの文字の欄 7 つも、自動の大文字化と自動修正を切る
 * (component プロジェクト・各部品を JSDOM に単体で描いて、描かれた DOM の属性を見る)。
 *
 * いきさつ: #823(Find in Folder の 3 欄・InstructionDialog の textarea)の照合で、2 属性がまだ無い文字の欄が 7 つ見つかった
 * (2026-12-10 loop/issue-823 の loop-item の調べ)。編集面・検索・置換・リンク・Go to の欄は要件74 の事後確認 (22) と #823 で済み。
 *
 * ## 受け入れ基準(オーケストレーターが決めたもの)とこのファイルの対応
 * 各欄は `autocapitalize="off"`・`autocorrect="off"` を持つ。加えて既存の欄の流儀(FindBar・GoToBar・Find in Folder)にそろえ、
 * `spellcheck="false"`・`autocomplete="off"` も持つ(今あるものは保ち、無いものは足す)。値は文字列の "off" / "false" で判定する。
 * - AC1: TerminalView.svelte の検索の欄(aria-label "Find in terminal")→ describe「AC1」
 * - AC2: TmuxPanel.svelte の 2 欄(data-testid `tmux-name-input`・`tmux-rename-input`)→ describe「AC2」
 * - AC3: WebTabView.svelte の URL の欄(class web-url・placeholder "Enter a URL…")とページ内検索の欄(placeholder "Find in page")
 *   → describe「AC3」
 * - AC4: agents/AgentsWindowView.svelte の 2 欄(data-testid `machines-filter`・`machines-add-input`)→ describe「AC4」
 * - AC7(2 周目に追加): Markdown の編集面のコードブロックの言語の欄(src/editor/node-views/index.ts の buildPre() が
 *   document.createElement('input') で作る `code-lang-chip`・type text)→ describe「AC7」。4 属性とも求める
 * - AC5(見張り: src/ の .svelte の文字の欄すべてと、.ts / .svelte のコードで作る欄)は src/lib/issue985-text-field-guard.test.ts
 * - AC6(実機)は tests/e2e/specs/issue985-gate.e2e.ts(scripts/gate-device/run-gate-spec.sh issue985。AC7 の実機は C1)
 *
 * ## 直す前に赤になる理由
 * - 7 欄のどれにも autocapitalize・autocorrect の属性が無い(getAttribute が null)
 * - spellcheck / autocomplete で赤になるもの: ターミナルの検索の欄(autocomplete が無い)・tmux の 2 欄(autocomplete が無い)・
 *   Web のページ内検索の欄(どちらも無い)・Machines の Filter(どちらも無い)。Web の URL の欄と Machines の Other host の欄は
 *   2 つとも今あるので、その件は今も緑(消えたら赤になる見張り)
 * - 各 describe の「前提」(欄が描かれ <input> である)は今も緑。欄が描かれなくなったら属性の件より先にここで分かる
 * - AC7: code-lang-chip は spellcheck="false" だけを持ち、autocapitalize・autocorrect・autocomplete が無い(2 件とも赤。前提は緑)
 *
 * ## 推奨の解釈(判断の記録: test-writer 2026-12-10)
 * - 値は文字列の "off" / "false" で判定する(#823・事後確認 (22) と同じ。"none" や真偽の false は通さない)
 * - TerminalView は xterm.js を使うが、`@xterm/*` を vi.mock で差し替えれば描ける(TerminalView.issue939.wiring.test.ts と同じ最小の
 *   モック)ので、静的な切り出しにせず描いて読む。検索の欄は Command + F(xterm の attachCustomKeyEventHandler に渡された関数)で開く
 * - WebTabView は url を空で描く(子の Web ビューを作らない= web_tab_create を呼ばない・外につながない)。ページ内検索の欄は
 *   部品の口 `openFind()`(Edit ▸ Find が呼ぶもの)で開く
 * - TmuxPanel の名前の欄は + (`tmux-new`)で、名前の変更の欄は行の右クリック → Rename Session… で開く(要件95 の wiring と同じ作法)
 * - AgentsWindowView の 2 欄は Machines… を押し、sshHosts が来ているときに出る
 * - AC7(test-writer 2 周目 2026-12-10): code-lang-chip は Viewer を丸ごと描かず、ProseMirror の EditorView に
 *   createNodeViews(MarkdownEditor.svelte が面に渡すのと同じ組み立て)を渡して、フェンスのコードブロック入りの文書を描いて読む
 *   (MarkdownNodeViews.wiring.test.ts は Viewer を描くが、ここでは xterm などのモックと混ぜないため軽い形にした。面に
 *   createNodeViews が渡っていることは MarkdownNodeViews.wiring.test.ts が確かめ、実機は issue985-gate の C1)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';

// ---------------------------------------------------------------------------
// xterm.js のモック(TerminalView.issue939.wiring.test.ts と同じ最小の形)
// ---------------------------------------------------------------------------

type Listener<T> = (arg: T) => void;

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	keyHandler: ((e: KeyboardEvent) => boolean) | null = null;
	resizeListeners: Listener<{ cols: number; rows: number }>[] = [];
	write = vi.fn((_data: string | Uint8Array, cb?: () => void) => cb?.());
	clear = vi.fn();
	focus = vi.fn();
	dispose = vi.fn();
	paste = vi.fn();
	clearSelection = vi.fn();
	getSelection = vi.fn(() => '');
	hasSelection = vi.fn(() => false);
	open = vi.fn((el: HTMLElement) => {
		this.element = el;
	});
	loadAddon = vi.fn((addon: { activate?: (t: MockTerminal) => void }) => {
		addon.activate?.(this);
	});
	attachCustomKeyEventHandler = vi.fn((h: (e: KeyboardEvent) => boolean) => {
		this.keyHandler = h;
	});
	registerLinkProvider = vi.fn(() => ({ dispose: vi.fn() }));
	constructor(options: Record<string, unknown>) {
		this.options = { ...options };
		MockTerminal.instances.push(this);
	}
	onData() {
		return { dispose: () => void 0 };
	}
	onBinary() {
		return { dispose: () => void 0 };
	}
	onResize(cb: Listener<{ cols: number; rows: number }>) {
		this.resizeListeners.push(cb);
		return { dispose: () => void 0 };
	}
	onBell() {
		return { dispose: () => void 0 };
	}
	onSelectionChange() {
		return { dispose: () => void 0 };
	}
	resize(cols: number, rows: number) {
		if (cols === this.cols && rows === this.rows) return;
		this.cols = cols;
		this.rows = rows;
		for (const l of this.resizeListeners) l({ cols, rows });
	}
}
class MockFitAddon {
	term: MockTerminal | null = null;
	fit = vi.fn(() => this.term?.resize(80, 24));
	proposeDimensions = vi.fn(() => ({ cols: 80, rows: 24 }));
	dispose = vi.fn();
	activate(t: MockTerminal) {
		this.term = t;
	}
}
class MockSearchAddon {
	findNext = vi.fn(() => true);
	findPrevious = vi.fn(() => true);
	clearDecorations = vi.fn();
	dispose = vi.fn();
	activate() {}
}
class MockWebglAddon {
	dispose = vi.fn();
	onContextLoss = vi.fn(() => ({ dispose: vi.fn() }));
	activate() {}
}
class MockUnicode11Addon {
	dispose = vi.fn();
	activate() {}
}

vi.mock('@xterm/xterm', () => ({ Terminal: MockTerminal }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: MockFitAddon }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: MockSearchAddon }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: MockWebglAddon }));
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: MockUnicode11Addon }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

// ---------------------------------------------------------------------------
// Tauri のモック(4 つの部品に共通)
// ---------------------------------------------------------------------------

class FakeChannel<T> {
	onmessage: (message: T) => void = () => void 0;
	constructor(handler?: (message: T) => void) {
		if (handler) this.onmessage = handler;
	}
}
vi.mock('@tauri-apps/api/core', () => ({ Channel: FakeChannel, invoke: vi.fn(async () => undefined), convertFileSrc: (p: string) => p }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: vi.fn(async () => 'Cancel'),
	ask: vi.fn(async () => false),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ destroy: vi.fn(), close: vi.fn(), label: 'vellis-1', onCloseRequested: vi.fn(async () => () => void 0) }),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));

type TmuxRow = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
const TMUX_ROW: TmuxRow = { id: '$4', name: 'vellis', title: null, folder: '.', opened: 'none', activity: 1000, age: '3 min ago' };

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	if (cmd === 'terminal_spawn') return { id: 7, notice: null };
	if (cmd === 'tmux_list') return { available: true, remote: false, defaultName: 'product-vellis', rows: [{ ...TMUX_ROW }] };
	if (cmd === 'tmux_new_session') return { id: '$11', name: String(args?.name) };
	if (cmd === 'web_tab_create') return { label: 'web-7', url: String(args?.url ?? '') };
	if (cmd === 'web_tab_reset_window') return 0;
	return null;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';
// 要件111 で改めた(B): TmuxPanel.svelte は SessionsPanel.svelte に替わった(契約1)。
import SessionsPanel from './SessionsPanel.svelte';
import WebTabView from './WebTabView.svelte';
import AgentsWindowView from './agents/AgentsWindowView.svelte';
import type { AgentsSnapshot, SshHostList } from '$lib/agents/snapshot';
import { EditorState } from 'prosemirror-state';
import { EditorView as PMView } from 'prosemirror-view';
import { parseMarkdownDocument } from '../editor/from-mdast';
import { createNodeViews } from '../editor/node-views';

// ---------------------------------------------------------------------------
// 判定
// ---------------------------------------------------------------------------

function expectNoAutoCorrection(el: Element | null, label: string) {
	expect(el, `${label} の入力欄`).not.toBeNull();
	expect(el!.getAttribute('autocapitalize'), `${label} の autocapitalize`).toBe('off');
	expect(el!.getAttribute('autocorrect'), `${label} の autocorrect`).toBe('off');
}

function expectNoSpellcheckNorAutocomplete(el: Element | null, label: string) {
	expect(el, `${label} の入力欄`).not.toBeNull();
	expect(el!.getAttribute('spellcheck'), `${label} の spellcheck`).toBe('false');
	expect(el!.getAttribute('autocomplete'), `${label} の autocomplete`).toBe('off');
}

/** 1 つの欄について 3 件(前提・2 属性・spellcheck と autocomplete)を足す。`open` は欄を開いて返す。 */
function fieldCases(label: string, type: string, open: () => Promise<Element | null>) {
	it(`前提: ${label}が描かれ、<input type="${type}">`, async () => {
		const el = await open();
		expect(el, `${label}が描かれていること`).not.toBeNull();
		expect(el!.tagName, `${label}は <input>`).toBe('INPUT');
		expect(el!.getAttribute('type'), `${label}の type`).toBe(type);
	});

	it(`${label}は autocapitalize="off"・autocorrect="off"`, async () => {
		expectNoAutoCorrection(await open(), label);
	});

	it(`${label}は spellcheck="false"・autocomplete="off"(既存の欄の流儀にそろえる)`, async () => {
		expectNoSpellcheckNorAutocomplete(await open(), label);
	});
}

/** ResizeObserver を空にし、requestAnimationFrame を setTimeout で回す(jsdom に無い・描画を待たない)。 */
function stubLayoutGlobals() {
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number);
}

beforeEach(() => {
	invoke.mockClear();
	MockTerminal.instances = [];
	localStorage.clear();
	Element.prototype.scrollIntoView = vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// AC1 — TerminalView の検索の欄
// ---------------------------------------------------------------------------

describe('AC1: ターミナルの検索の欄(Find in terminal)は autocapitalize="off"・autocorrect="off"(spellcheck="false"・autocomplete="off" も)', () => {
	beforeEach(() => {
		vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({ getPropertyValue: () => '' }) as unknown as CSSStyleDeclaration);
		stubLayoutGlobals();
		if (!window.matchMedia) {
			window.matchMedia = ((query: string) =>
				({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
		}
		vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
	});

	/** 描いて、Command + F(xterm に渡したキーの関数)で検索の欄を開く。 */
	async function openTerminalSearch(): Promise<Element | null> {
		const { container } = render(TerminalView, { props: {} as never });
		await vi.waitFor(() => expect(invoke.mock.calls.some(([c]) => c === 'terminal_spawn')).toBe(true));
		const term = MockTerminal.instances.at(-1)!;
		expect(term.keyHandler, 'xterm にキーの関数が渡されている').not.toBeNull();
		const preventDefault = vi.fn();
		term.keyHandler!({ type: 'keydown', key: 'f', metaKey: true, shiftKey: false, altKey: false, ctrlKey: false, isComposing: false, preventDefault } as unknown as KeyboardEvent);
		return vi.waitFor(() => {
			const el = container.querySelector('input[aria-label="Find in terminal"]');
			expect(el, 'Command + F で検索の欄が開く').not.toBeNull();
			return el;
		});
	}

	fieldCases('ターミナルの検索の欄(Find in terminal)', 'text', openTerminalSearch);
});

// ---------------------------------------------------------------------------
// AC2 — TmuxPanel の 2 欄
// ---------------------------------------------------------------------------

// 要件111 ステージ1 第2周a で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (f)・契約1・7):
//   前: TmuxPanel の 2 欄(新しいセッションの名前の欄 tmux-name-input と名前の変更の欄 tmux-rename-input)
//   後: 新しいセッションは名前を聞かずに作るので名前の欄は無い((f))。名前の変更の欄は Sessions のパネル(SessionsPanel.svelte)の
//       tmux のセッションの行にあり、期待(autocapitalize="off" など)は同じ(B)
describe('AC2: Sessions のパネルの tmux のセッションの行の名前の変更の欄(tmux-rename-input)は autocapitalize="off"・autocorrect="off"(spellcheck="false"・autocomplete="off" も)', () => {
	function mountPanel() {
		return render(SessionsPanel, { props: { rootUri: 'file:///Users/x/repo', active: true, onOpenTmux: vi.fn() } });
	}

	async function openRenameField(): Promise<Element | null> {
		mountPanel();
		const row = await waitFor(() => screen.getByTestId(`tmux-row-${TMUX_ROW.id}`));
		await fireEvent.contextMenu(row);
		const item = await waitFor(() => {
			const found = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((el) => el.textContent?.trim() === 'Rename Session…');
			expect(found, 'the row menu has Rename Session…').toBeDefined();
			return found!;
		});
		await fireEvent.click(item);
		return waitFor(() => within(screen.getByTestId(`tmux-row-${TMUX_ROW.id}`)).getByTestId('tmux-rename-input'));
	}

	fieldCases('セッションの名前の変更の欄(tmux-rename-input)', 'text', openRenameField);
});

// ---------------------------------------------------------------------------
// AC3 — WebTabView の URL の欄とページ内検索の欄
// ---------------------------------------------------------------------------

describe('AC3: Web のタブの URL の欄(web-url)とページ内検索の欄(Find in page)は autocapitalize="off"・autocorrect="off"(spellcheck="false"・autocomplete="off" も)', () => {
	beforeEach(() => {
		stubLayoutGlobals();
	});

	/** url を空で描く(子の Web ビューは作らない)。 */
	function mountTab() {
		return render(WebTabView, { props: { url: '', active: true, visible: true, zoom: 100, root: 'file:///Users/x/repo', onState: vi.fn() } as never });
	}

	async function openUrlField(): Promise<Element | null> {
		const { container } = mountTab();
		const el = await waitFor(() => {
			const found = container.querySelector('input.web-url[placeholder^="Enter a URL"]');
			expect(found, 'the URL field').not.toBeNull();
			return found;
		});
		expect(invoke.mock.calls.some(([c]) => c === 'web_tab_create'), 'url が空なので子の Web ビューは作らない').toBe(false);
		return el;
	}

	async function openFindField(): Promise<Element | null> {
		const { container, component } = mountTab();
		await (component as unknown as { openFind: () => Promise<void> }).openFind();
		return waitFor(() => {
			const found = container.querySelector('input[placeholder="Find in page"]');
			expect(found, 'openFind() で Find in page の欄が開く').not.toBeNull();
			return found;
		});
	}

	fieldCases('URL の欄(input.web-url・Enter a URL…)', 'text', openUrlField);
	fieldCases('ページ内検索の欄(Find in page)', 'text', openFindField);
});

// ---------------------------------------------------------------------------
// AC4 — AgentsWindowView の 2 欄(Machines のシート)
// ---------------------------------------------------------------------------

describe('AC4: Agents の窓の Machines の Filter(machines-filter)と Other host(machines-add-input)は autocapitalize="off"・autocorrect="off"(spellcheck="false"・autocomplete="off" も)', () => {
	const NOW = 1_796_400_000_000;
	const snapshot: AgentsSnapshot = {
		machines: [{ name: 'This Mac', places: [], remote: null }],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
	const hosts: SshHostList = { config_hosts: ['mac-mini', 'raspi'], selected: ['mac-mini'], warnings: [] };

	async function openSheetField(testid: string): Promise<Element | null> {
		render(AgentsWindowView, {
			props: {
				snapshot,
				alwaysOnTop: false,
				nowMs: NOW,
				onToggleAlwaysOnTop: vi.fn(),
				onFocusSession: vi.fn(),
				onMarkRead: vi.fn(),
				sshHosts: hosts,
				onLoadSshHosts: vi.fn(),
				onSetRemoteHosts: vi.fn(),
			} as never,
		});
		await fireEvent.click(screen.getByTestId('agents-machines'));
		return screen.findByTestId(testid);
	}

	fieldCases('Machines の Filter の欄(machines-filter)', 'search', () => openSheetField('machines-filter'));
	fieldCases('Machines の Other host の欄(machines-add-input)', 'text', () => openSheetField('machines-add-input'));
});

// ---------------------------------------------------------------------------
// AC7 — Markdown の編集面のコードブロックの言語の欄(code-lang-chip)
// ---------------------------------------------------------------------------

describe('AC7: コードブロックの言語の欄(code-lang-chip・node-views の buildPre が作る)は autocapitalize="off"・autocorrect="off"(spellcheck="false"・autocomplete="off" も)', () => {
	const views: PMView[] = [];

	afterEach(() => {
		for (const v of views.splice(0)) {
			const host = v.dom.parentElement;
			v.destroy();
			host?.remove();
		}
	});

	/** フェンスのコードブロック入りの文書を、面と同じ createNodeViews を渡した ProseMirror に描き、言語の欄を返す。 */
	async function openChip(): Promise<Element | null> {
		const doc = parseMarkdownDocument('# Notes\n\n```python\nprint("hi")\n```\n').doc;
		const host = document.createElement('div');
		document.body.appendChild(host);
		const view = new PMView(host, {
			state: EditorState.create({ doc }),
			nodeViews: createNodeViews({ uri: 'file:///Users/x/notes.md', codeTheme: () => 'github-light', codeBlocks: new Set(), rawHtmlCache: new Map() }),
		});
		views.push(view);
		const chip = host.querySelector('[data-testid="code-lang-chip"]');
		expect(chip, 'the code block has a language field').not.toBeNull();
		expect((chip as HTMLInputElement).value, 'the language field shows the fence language').toBe('python');
		return chip;
	}

	fieldCases('コードブロックの言語の欄(code-lang-chip)', 'text', openChip);
});
