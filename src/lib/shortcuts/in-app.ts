/**
 * 画面の中のキー(メニューに無いキー)の表(要件130 契約3 の 2)。ここ 1 か所に置き、一覧(Help ▸ Keyboard Shortcuts)も
 * キーを処理する側(`isShortcut`・`keymapKey`)も、ここを読む。
 *
 * - `keys` はメニューのアクセラレータと同じ綴り。並べたキーはどれを押しても同じ働き(「向き」のキーは押した向きに動く)
 * - `note` は、同じキーがほかの働きも持つときや、効く場所が限られるときに書く
 * - Mac のどのアプリでも同じ決まりの動き(Escape で閉じる・入力欄の Return・文字の編集)は載せない
 *   (載せないものの理由の一覧= key-handlers.req130.acceptance.test.ts)
 */
import { COARSE_STEP_SECONDS, FINE_STEP_SECONDS, LARGE_FRAME_STEP } from '$lib/media-steps';

export interface InAppShortcut {
	id: string;
	name: string;
	keys: readonly string[];
	note?: string;
}

const ON_MACHINE = 'Select Folder… on an SSH machine';
const STEP = `1 frame in a video, ${COARSE_STEP_SECONDS} s in audio`;
const SHIFT_STEP = `${LARGE_FRAME_STEP} frames in a video, ${FINE_STEP_SECONDS} s in audio`;

export const IN_APP_SHORTCUTS: readonly { title: string; rows: readonly InAppShortcut[] }[] = [
	{
		title: 'Tabs',
		rows: [
			{ id: 'tabs.next', name: 'Next Tab', keys: ['Control+Tab'] },
			{ id: 'tabs.previous', name: 'Previous Tab', keys: ['Control+Shift+Tab'] },
		],
	},
	{
		title: 'Dashboard',
		rows: [
			{ id: 'dashboard.move', name: 'Move between Bookmarks', keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], note: 'Bookmarks' },
			{ id: 'dashboard.reorder', name: 'Reorder the Bookmark', keys: ['Alt+ArrowLeft', 'Alt+ArrowRight', 'Alt+ArrowUp', 'Alt+ArrowDown'], note: 'Bookmarks' },
			{ id: 'dashboard.move-row', name: 'Move between Rows', keys: ['ArrowUp', 'ArrowDown'], note: 'Recent Folders and Recently Modified' },
			{ id: 'dashboard.remove-recent', name: 'Remove from the List', keys: ['Backspace', 'Delete'], note: 'Recent Folders' },
			{ id: 'dashboard.close', name: 'Close the Dashboard', keys: ['Escape'], note: 'When it was opened from Go ▸ Dashboard' },
			{ id: 'remote-folders.previous', name: 'Previous Folder', keys: ['ArrowUp'], note: ON_MACHINE },
			{ id: 'remote-folders.next', name: 'Next Folder', keys: ['ArrowDown'], note: ON_MACHINE },
			{ id: 'remote-folders.enter', name: 'Go into the Folder', keys: ['Enter'], note: ON_MACHINE },
			{ id: 'remote-folders.parent', name: 'Go to the Parent Folder', keys: ['CmdOrCtrl+ArrowUp'], note: ON_MACHINE },
		],
	},
	{
		title: 'Editor',
		rows: [
			{ id: 'editor.indent', name: 'Increase Indent', keys: ['Tab'], note: 'In a table, the next cell' },
			{ id: 'editor.outdent', name: 'Decrease Indent', keys: ['Shift+Tab'], note: 'In a table, the previous cell' },
			{ id: 'editor.move-line-up', name: 'Move Line Up', keys: ['Alt+ArrowUp'], note: 'In code and plain text' },
			{ id: 'editor.move-line-down', name: 'Move Line Down', keys: ['Alt+ArrowDown'], note: 'In code and plain text' },
			{ id: 'editor.toggle-comment', name: 'Toggle Line Comment', keys: ['CmdOrCtrl+/'], note: 'In code. Elsewhere it opens Keyboard Shortcuts' },
			{ id: 'editor.line-break', name: 'Line Break', keys: ['Shift+Enter'], note: 'In Markdown' },
			{ id: 'editor.leave-code-block', name: 'Leave the Code Block', keys: ['Control+Enter'], note: 'In a code block in Markdown' },
		],
	},
	{
		title: 'Find',
		rows: [
			{ id: 'find.next', name: 'Find Next', keys: ['Enter'] },
			{ id: 'find.previous', name: 'Find Previous', keys: ['Shift+Enter'] },
			{ id: 'find.next-web', name: 'Find Next', keys: ['CmdOrCtrl+G'], note: 'In a web tab' },
			{ id: 'find.replace', name: 'Replace', keys: ['Enter'], note: 'In the Replace field' },
			{ id: 'find.close', name: 'Close the Find Bar', keys: ['Escape'] },
		],
	},
	{
		title: 'Terminal',
		rows: [
			{ id: 'terminal.clear', name: 'Clear', keys: ['CmdOrCtrl+K'], note: 'In a terminal' },
			{ id: 'terminal.find', name: 'Find in the Terminal', keys: ['CmdOrCtrl+F'], note: 'In a terminal' },
		],
	},
	{
		title: 'Audio and Video',
		rows: [
			{ id: 'media.play', name: 'Play / Pause', keys: ['Space'] },
			{ id: 'media.back', name: 'Back', keys: ['ArrowLeft'], note: STEP },
			{ id: 'media.forward', name: 'Forward', keys: ['ArrowRight'], note: STEP },
			{ id: 'media.back-shift', name: 'Back', keys: ['Shift+ArrowLeft'], note: SHIFT_STEP },
			{ id: 'media.forward-shift', name: 'Forward', keys: ['Shift+ArrowRight'], note: SHIFT_STEP },
			{ id: 'media.faster', name: 'Speed Up', keys: ['Shift+.'] },
			{ id: 'media.slower', name: 'Slow Down', keys: ['Shift+,'] },
			{ id: 'media.zoom-waveform', name: 'Zoom the Waveform', keys: ['Alt+scroll'] },
			{ id: 'media.move-waveform', name: 'Move along the Waveform', keys: ['Shift+scroll'] },
		],
	},
];
