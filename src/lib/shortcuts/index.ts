/**
 * ショートカットキーの一覧(要件130)。メニューの組(Rust の `keyboard_shortcuts` の答え)と画面の中のキーの表
 * (`./in-app`)を同じ形にし、書き方をそろえ、絞り込む。キーを処理する側の照合(`isShortcut`・`keymapKey`)もここ。
 * 画面は `KeyboardShortcutsView.svelte`。
 */
import { IN_APP_SHORTCUTS, type InAppShortcut } from './in-app';

export { IN_APP_SHORTCUTS, type InAppShortcut };

/** Rust の command `keyboard_shortcuts` の答えの 1 組(menu.rs の MenuShortcutGroup)。 */
export interface MenuShortcutGroup {
	title: string;
	items: { label: string; accelerator: string }[];
}

/** 画面に出す 1 行。 */
export interface ShortcutRow {
	name: string;
	/** `Shift + Command + N` の形。同じ働きのキーが複数あれば ` / ` でつなぐ。 */
	keys: string;
	note?: string;
}

/** 画面に出す 1 組。 */
export interface ShortcutGroup {
	title: string;
	rows: ShortcutRow[];
}

// --- キーの綴りと書き方 -------------------------------------------------------

type Modifier = 'Control' | 'Option' | 'Shift' | 'Command';

/** 書く順(契約2 の 5)。 */
const MODIFIER_ORDER: readonly Modifier[] = ['Control', 'Option', 'Shift', 'Command'];

/** アクセラレータの修飾キーの綴り(小文字)。`CmdOrCtrl` は、画面の中の処理が今までどおり Command で見る。 */
const MODIFIERS: Readonly<Record<string, Modifier>> = {
	control: 'Control',
	ctrl: 'Control',
	alt: 'Option',
	option: 'Option',
	shift: 'Shift',
	cmdorctrl: 'Command',
	cmdorcontrol: 'Command',
	commandorctrl: 'Command',
	commandorcontrol: 'Command',
	cmd: 'Command',
	command: 'Command',
	super: 'Command',
};

/** キーの名前(小文字。アクセラレータの綴りと `KeyboardEvent.key` の両方)→ 一覧の書き方。 */
const KEY_NAMES: Readonly<Record<string, string>> = {
	' ': 'Space',
	enter: 'Return',
	esc: 'Escape',
	backspace: 'Delete',
	delete: 'Forward Delete',
	left: '←',
	arrowleft: '←',
	right: '→',
	arrowright: '→',
	up: '↑',
	arrowup: '↑',
	down: '↓',
	arrowdown: '↓',
	pageup: 'Page Up',
	pagedown: 'Page Down',
	backquote: '`',
	backslash: '\\',
	bracketleft: '[',
	bracketright: ']',
	comma: ',',
	equal: '=',
	minus: '-',
	period: '.',
	quote: "'",
	semicolon: ';',
	slash: '/',
};

function keyName(key: string): string {
	return KEY_NAMES[key.toLowerCase()] ?? (key.length === 1 ? key.toUpperCase() : key);
}

interface Chord {
	modifiers: ReadonlySet<Modifier>;
	/** 修飾キーでないキー(綴りのまま)。 */
	key: string;
}

function parseAccelerator(accelerator: string): Chord {
	const parts = accelerator.split('+');
	const key = parts.pop() || '+';
	const modifiers = new Set<Modifier>();
	for (const part of parts) {
		const modifier = MODIFIERS[part.toLowerCase()];
		if (modifier) modifiers.add(modifier);
	}
	return { modifiers, key };
}

/** アクセラレータの綴り → 一覧の書き方(`CmdOrCtrl+Shift+N` → `Shift + Command + N`)。 */
export function formatKeys(accelerator: string): string {
	const { modifiers, key } = parseAccelerator(accelerator);
	return [...MODIFIER_ORDER.filter((m) => modifiers.has(m)), keyName(key)].join(' + ');
}

// --- 一覧の組 -----------------------------------------------------------------

/** メニューの組。並びと名前は Rust の答えのまま。 */
export function menuShortcutGroups(menu: readonly MenuShortcutGroup[]): ShortcutGroup[] {
	return menu.map(({ title, items }) => ({ title, rows: items.map(({ label, accelerator }) => ({ name: label, keys: formatKeys(accelerator) })) }));
}

function shownKeys(shortcut: InAppShortcut): string {
	return shortcut.keys.map(formatKeys).join(' / ');
}

/** 画面の中のキーの組。 */
export function inAppShortcutGroups(): ShortcutGroup[] {
	return IN_APP_SHORTCUTS.map(({ title, rows }) => ({
		title,
		rows: rows.map((row) => ({ name: row.name, keys: shownKeys(row), note: row.note })),
	}));
}

// --- 絞り込み(契約2 の 3) ------------------------------------------------------

const ABBREVIATIONS: Readonly<Record<string, string>> = { cmd: 'command', ctrl: 'control', opt: 'option' };
const spelledOut = (word: string) => ABBREVIATIONS[word] ?? word;

/** 一覧の書き方と違うキーの呼び名 → 一覧のキー(小文字)。語が丸ごと一致したときだけ見る。`esc` は `escape` の頭に当たるので要らない。 */
const KEY_ALIASES: ReadonlyMap<string, readonly string[]> = new Map([
	['left', ['←']],
	['right', ['→']],
	['up', ['↑']],
	['down', ['↓']],
	['arrow', ['←', '→', '↑', '↓']],
	['enter', ['return']],
]);

function matchesPart(part: string, word: string): boolean {
	return (word.length === 1 ? part === word : part.startsWith(word)) || (KEY_ALIASES.get(word)?.includes(part) ?? false);
}

/**
 * 語(`cmd+shift+n` なら 3 つ・`left` なら 1 つ)が、行のキーのどれか 1 つに全部当たるか。順は問わない。1 文字の語はそのキーだけ・
 * 長い語は打ちかけでも当たるように頭から見る。
 */
function matchesChord(keys: string, words: readonly string[]): boolean {
	return keys.split(' / ').some((chord) => {
		const parts = chord.split(' + ');
		return words.every((word) => parts.some((part) => matchesPart(part, word)));
	});
}

/** 名前・キー・組の名前の部分一致で絞る(大文字小文字なし)。組の名前に当たれば、その組の行を全部残す。元の組は変えない。 */
export function filterShortcutGroups(groups: readonly ShortcutGroup[], query: string): ShortcutGroup[] {
	const text = query.trim().toLowerCase();
	if (text === '') return [...groups];
	const words = text.split('+').map((word) => spelledOut(word.trim())).filter((word) => word !== '');
	const matches = (row: ShortcutRow) => {
		const keys = row.keys.toLowerCase();
		return row.name.toLowerCase().includes(text) || keys.includes(spelledOut(text)) || (words.length > 0 && matchesChord(keys, words));
	};
	return groups
		.map((group) => (group.title.toLowerCase().includes(text) ? group : { ...group, rows: group.rows.filter(matches) }))
		.filter((group) => group.rows.length > 0);
}

// --- キーを処理する側 -----------------------------------------------------------

const BY_ID: ReadonlyMap<string, { shortcut: InAppShortcut; chords: readonly Chord[] }> = new Map(
	IN_APP_SHORTCUTS.flatMap(({ rows }) => rows).map((shortcut) => [shortcut.id, { shortcut, chords: shortcut.keys.map(parseAccelerator) }]),
);

function entryOf(id: string) {
	const entry = BY_ID.get(id);
	if (!entry) throw new Error(`no shortcut "${id}" in IN_APP_SHORTCUTS`);
	return entry;
}

/**
 * keydown が表の `id` のキーか。修飾キーは過不足なく一致(`event` に無い欄は「押していない」とみなす=見ない修飾キーは渡さない)。
 * 英字は大文字小文字を区別しない(Caps Lock)。
 */
export function isShortcut(
	event: Pick<KeyboardEvent, 'key'> & Partial<Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>>,
	id: string,
): boolean {
	const name = keyName(event.key);
	return entryOf(id).chords.some(
		({ modifiers, key }) =>
			keyName(key) === name &&
			modifiers.has('Control') === (event.ctrlKey ?? false) &&
			modifiers.has('Option') === (event.altKey ?? false) &&
			modifiers.has('Shift') === (event.shiftKey ?? false) &&
			modifiers.has('Command') === (event.metaKey ?? false),
	);
}

/** 表の `id` のキーの書き方(ボタンの title やプレーヤーの中の一覧に使う)。 */
export function shortcutKeys(id: string): string {
	return shownKeys(entryOf(id).shortcut);
}

const KEYMAP_MODIFIERS: Readonly<Record<Modifier, string>> = { Control: 'Ctrl', Option: 'Alt', Shift: 'Shift', Command: 'Mod' };

/** 表の `id` の(先頭の)キーを CodeMirror / ProseMirror の keymap の綴りに直す(`CmdOrCtrl+/` → `Mod-/`)。 */
export function keymapKey(id: string): string {
	const { modifiers, key } = entryOf(id).chords[0]!;
	return [...MODIFIER_ORDER.filter((m) => modifiers.has(m)).map((m) => KEYMAP_MODIFIERS[m]), key].join('-');
}
