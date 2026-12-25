/**
 * タブの中身の枠(要件92 契約16・契約8 の 6・契約9 の 1・3・契約14 の 3)。
 *
 * タブの中身は「種類」を持ち、種類ごとに 見出しの作り方・置き換えてよいか・分割したときの複製の仕方・閉じるときの確認・
 * 表でないあいだの扱い を **1 つの表(登録簿)** に書く。要件76(ターミナル)・77(AI エージェント)は、`TabContent` の union と
 * `CONTENT_KINDS` に行を足すだけで中央領域のタブに入る(契約16 の 2)。
 *
 * 判断に要る外の事実(文書が未保存か)は `ContentContext` で呼ぶ側が渡す(登録簿を stores に依存させない=
 * panel-registry の `isEnabled` と同じ分担)。
 */
import { detectFileType } from '$lib/file-type';
import { sanitizeUntrustedText } from '$lib/untrusted-text';
import { decodePercentLenient } from '$lib/uri';

export type DocumentContent = { kind: 'document'; uri: string };
export type EmptyContent = { kind: 'empty' };
/**
 * 要件76 のターミナル。セッション ID は持たない(spawn の後に決まり、reload では復元しない。タブの id ↔ セッションの対応は
 * ページが持つ)。
 * 要件76 ステージ2(AC-76-33): folder=Open in Terminal で右クリックしたフォルダの URI(file:// か ssh://。変形しない)。
 * フォルダを渡さなければ鍵ごと無い(起動するフォルダは root)。reload では今のとおり空のタブに戻す。
 */
export type TerminalContent = { kind: 'terminal'; folder?: string };
/**
 * 要件93 の Web のタブ(契約1 の 1)。url=今の URL(空=まだ開いていない Open URL… のタブ)・title=ページのタイトル。
 */
export type WebContent = { kind: 'web'; url: string; title?: string };
/**
 * 要件95 の tmux のタブ(契約7 の 1)。session=セッション名(ID はサーバーが動き直すと変わるので、attach の前に名前から引き直す)。
 */
export type TmuxContent = {
	kind: 'tmux';
	session: string;
	/** 要件98 契約14: the SSH machine (one of `agents.remoteHosts`) whose session it is; none = this Mac. */
	host?: string;
};

/**
 * 要件98 契約14: a tmux tab's machine as kept — `[user@]host[:port]` as the list of machines has it: not empty,
 * no white space, control characters or `/`, and not starting with `-` (never an ssh option). Rust checks it
 * against the list again before anything runs.
 */
export function isTmuxHost(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		value.length > 0 &&
		!value.startsWith('-') &&
		!/[\s/\u0000-\u001f\u007f-\u009f]/.test(value)
	);
}

/** A tmux tab's content: the `host` key only for a session of an SSH machine (this Mac's keeps 要件95's shape). */
export function tmuxContent(session: string, host?: string): TmuxContent {
	return host === undefined ? { kind: 'tmux', session } : { kind: 'tmux', session, host };
}
/** 要件77 は union に自分の種類を足す。 */
/** 要件96 契約1 の 3: ブランチのツリーのタブ。窓のルートのリポジトリを映す(中身は持たない)。 */
export type BranchesContent = { kind: 'branches' };
/**
 * 要件102 契約8 の 1: Claude Code の background のセッションにつないだタブ(`claude attach <id>`)。
 * sessionId=`claude agents --json` の id(attach に渡す)・name=見出しの名前。
 */
export type ClaudeAttachContent = { kind: 'claude-attach'; sessionId: string; name: string };
/** 要件130 契約2: ショートカットキーの一覧のタブ(Help ▸ Keyboard Shortcuts)。中身は持たない。 */
export type ShortcutsContent = { kind: 'shortcuts' };
export type TabContent =
	| DocumentContent
	| EmptyContent
	| TerminalContent
	| WebContent
	| TmuxContent
	| BranchesContent
	| ClaudeAttachContent
	| ShortcutsContent;
export type ContentKind = TabContent['kind'];

/** この Mac のターミナルの中身か: ターミナルか、この Mac の tmux のセッション(host なし。要件111 契約9・11)。 */
export function isLocalTerminalContent(content: TabContent | undefined): boolean {
	return content?.kind === 'terminal' || (content?.kind === 'tmux' && content.host === undefined);
}

/** 表でないあいだ: 'keep'=描いたまま残す・'suspend'=描画の負荷を止める(3D・動画・PDF・音声=契約14 の 2・3)。 */
export type HiddenPolicy = 'keep' | 'suspend';
/**
 * 閉じるときの確認: 'none'=聞かない・'unsaved'=未保存の確認(今の Save / Don't Save / Cancel)・
 * 'terminal'=実行中のプロセスがあれば確認(要件76 契約7。実行中かは非同期なので呼ぶ側が terminal_busy で確かめる)。
 */
export type CloseConfirm = 'none' | 'unsaved' | 'terminal';

/** 判断に要る外の事実(文書が未保存か)。文書の表(stores)が渡す。 */
export interface ContentContext {
	isDirty(uri: string): boolean;
}

export interface ContentKindDefinition<C extends TabContent = TabContent> {
	kind: C['kind'];
	/** 見出し(契約9 の 1)。文書=ファイル名(パーセント復号・ssh の authority は出ない)。空=EMPTY_TAB_TITLE。 */
	title(content: C): string;
	/** ポインタを載せたときの説明(契約9 の 3)。file:// は復号した絶対パス・ssh は URI そのまま・空は null。 */
	tooltip(content: C): string | null;
	/** 契約8 の 1・6: ツリーなどのクリックが今のタブを置き換えてよいか。文書=未保存でないとき・空=常に真。 */
	replaceable(content: C, ctx: ContentContext): boolean;
	/** 契約16 の 1・契約11 の 2: 分割したとき新しいグループに何を置くか(第3段で使う。既定 'same')。 */
	onSplit: 'same' | 'empty';
	/** 契約10 の 5・契約16: 閉じるときの確認。文書=未保存なら 'unsaved'・空='none'。 */
	closeConfirm(content: C, ctx: ContentContext): CloseConfirm;
	/**
	 * 契約14 の 3: 表でないあいだ。文書=3D(model3d)・動画・音声・PDF は 'suspend'、ほかは 'keep'。空='keep'。
	 * 効くのは keepMounted=true の種類(持ち続ける部品の負荷を止めるか)。
	 */
	whenHidden(content: C): HiddenPolicy;
	/**
	 * 表でないあいだも部品(DOM)を持ち続けるか(契約16)。true=MainArea が表でないタブの枠にも中身を描き hidden で隠す。
	 * false=表のタブだけ描き、表でない中身は作り直す(empty)。
	 * 文書は第3段b から true(グループの中で描いたまま)。要件76 のターミナルも true(セッションの画面と実行中のプロセスを部品が持つ)。
	 */
	keepMounted: boolean;
	/**
	 * 契約17 の 3(Move Tab to New Window)で別の窓へ移せるか。terminal・tmux・claude-attach はセッションを窓が持つので false
	 * (要件76 読み替え 4・要件95 契約7 の 2・要件102 契約8 の 3)。
	 */
	movesToNewWindow: boolean;
	/** 中の OSC 7501 の記録を Rust に送るか(要件102。terminal と tmux だけ。claude-attach の記録は行にしない=周回0 の 3)。 */
	reportsProgramStatus: boolean;
}

/** 空のタブの見出し(File ▸ New Tab の項目名と同じ)。 */
export const EMPTY_TAB_TITLE = 'New Tab';

/** ターミナルのタブの見出し(要件76 読み替え 2。何個あっても同じ)。 */
export const TERMINAL_TAB_TITLE = 'Terminal';

/** 表でないあいだ描画の負荷を止める種類(契約14 の 2・3=(r) 確定)。 */
const SUSPENDED_TYPES = new Set(['model3d', 'video', 'audio', 'pdf']);

/** `scheme://authority/path` のパスの部分(パーセント符号のまま)。scheme の無い文字列はそのまま。 */
export function uriPath(uri: string): string {
	const scheme = uri.indexOf('://');
	if (scheme < 0) return uri;
	const slash = uri.indexOf('/', scheme + 3);
	return slash < 0 ? '/' : uri.slice(slash);
}

/** 見出しのファイル名: パスの最後の区切りの後(復号)。空になるとき(`/` で終わる・`/` だけ)は手前の区切りか URI そのもの。 */
function documentTitle(uri: string): string {
	const segments = uriPath(uri)
		.split('/')
		.filter((s) => s.length > 0);
	const last = segments.at(-1);
	if (last !== undefined) return decodePercentLenient(last);
	return uri.length > 0 ? uri : EMPTY_TAB_TITLE;
}

const DOCUMENT_KIND: ContentKindDefinition<DocumentContent> = {
	kind: 'document',
	title: (content) => documentTitle(content.uri),
	tooltip: (content) => (content.uri.startsWith('file://') ? decodePercentLenient(uriPath(content.uri)) : content.uri),
	replaceable: (content, ctx) => !ctx.isDirty(content.uri),
	onSplit: 'same',
	closeConfirm: (content, ctx) => (ctx.isDirty(content.uri) ? 'unsaved' : 'none'),
	whenHidden: (content) => (SUSPENDED_TYPES.has(detectFileType(content.uri)) ? 'suspend' : 'keep'),
	// 第3段b(契約14 の 3・(ae)): 表でないタブの中身も描いたまま残す(数の上限なし)。'suspend' の種類は TabContent が負荷を止める。
	keepMounted: true,
	movesToNewWindow: true,
	reportsProgramStatus: false
};

const EMPTY_KIND: ContentKindDefinition<EmptyContent> = {
	kind: 'empty',
	title: () => EMPTY_TAB_TITLE,
	tooltip: () => null,
	replaceable: () => true,
	onSplit: 'same',
	closeConfirm: () => 'none',
	whenHidden: () => 'keep',
	keepMounted: false,
	movesToNewWindow: true,
	reportsProgramStatus: false
};

/**
 * 要件76 読み替え 2: 置き換えない(要件92 契約8 の 6)・閉じるときは実行中なら確認(契約7)・表でないあいだも部品を隠したまま
 * 持ち、出力も受け続ける((p) 確定)・分割しても複製しない。
 */
const TERMINAL_KIND: ContentKindDefinition<TerminalContent> = {
	kind: 'terminal',
	title: () => TERMINAL_TAB_TITLE,
	tooltip: () => null,
	replaceable: () => false,
	onSplit: 'empty',
	closeConfirm: () => 'terminal',
	whenHidden: () => 'keep',
	keepMounted: true,
	movesToNewWindow: false,
	reportsProgramStatus: true
};

/**
 * 要件111 契約11 (j): セッションのタブ(kind tmux)の見出しは名前だけ。中身の種類が変わっても変わらない。
 * #1080: 表示にだけ sanitize を通す(照合・attach・保存は生の `content.session`)。
 */
export function tmuxTabTitle(session: string): string {
	return sanitizeUntrustedText(session);
}

/**
 * 要件95 契約7 の 2: 置き換えない・閉じるときの確認なし(切り離すだけ)・表でないあいだも部品を持ち続け出力も受ける・
 * 分割しても複製しない(terminal と同じ。確認だけが違う)。
 */
const TMUX_KIND: ContentKindDefinition<TmuxContent> = {
	kind: 'tmux',
	title: (content) => tmuxTabTitle(content.session),
	// Issue #1001(要件98 試用 8): リモートのタブはホストを添えて、この Mac の同じ名前のタブと見分ける。この Mac は null のまま。
	tooltip: (content) =>
		content.host === undefined ? null : `tmux: ${tmuxTabTitle(content.session)} on ${sanitizeUntrustedText(content.host)}`,
	replaceable: () => false,
	onSplit: 'empty',
	closeConfirm: () => 'none',
	whenHidden: () => 'keep',
	keepMounted: true,
	movesToNewWindow: false,
	reportsProgramStatus: true
};

/** 要件95 契約8 の 4: 復元で受け入れるセッション名(空でない・制御文字を含まない)。 */
function isTmuxSessionName(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0 && !/[\u0000-\u001f\u007f]/.test(value);
}

/** 要件102 契約8 の 1: claude-attach のタブの見出し。 */
export function claudeAttachTabTitle(name: string): string {
	return `claude: ${name}`;
}

/**
 * 要件102 契約8 の 3: tmux と同じ決めごと(置き換えない・閉じるときの確認なし=閉じても background のセッションは動き続ける・
 * 表でないあいだも部品を持ち続け出力も受ける・分割しても複製しない)。
 */
const CLAUDE_ATTACH_KIND: ContentKindDefinition<ClaudeAttachContent> = {
	kind: 'claude-attach',
	title: (content) => claudeAttachTabTitle(content.name),
	tooltip: () => null,
	replaceable: () => false,
	onSplit: 'empty',
	closeConfirm: () => 'none',
	whenHidden: () => 'keep',
	keepMounted: true,
	movesToNewWindow: false,
	reportsProgramStatus: false
};

/** 要件102 契約11 の 4: attach の id(英数字で始まり英数字と - _ だけ・64 文字以下。Rust の is_claude_attach_id と同じ形)。 */
export function isClaudeAttachId(value: unknown): value is string {
	return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value);
}

/** 要件93 契約9 の 1: タイトル。空ならホスト + パス。URL も無ければ 'New Tab'。 */
export function webTitle(content: WebContent): string {
	if (content.title && content.title.trim().length > 0) return content.title;
	try {
		const u = new URL(content.url);
		return u.host + (u.pathname === '/' ? '' : u.pathname);
	} catch {
		return EMPTY_TAB_TITLE;
	}
}

/** 要件93 契約1 の 1: 置き換えてよい・確認なし・分割は同じ URL・表でないあいだは隠すだけ(部品は持ち続ける)。 */
const WEB_KIND: ContentKindDefinition<WebContent> = {
	kind: 'web',
	title: webTitle,
	tooltip: (content) => (content.url.length > 0 ? content.url : null),
	replaceable: () => true,
	onSplit: 'same',
	closeConfirm: () => 'none',
	whenHidden: () => 'keep',
	keepMounted: true,
	movesToNewWindow: true,
	reportsProgramStatus: false
};

/** 要件96 契約1 の 3: ブランチのツリーのタブの見出し(View ▸ Branches と同じ)。 */
export const BRANCHES_TAB_TITLE = 'Branches';

/**
 * 要件96 契約1 の 3: 置き換えない・閉じるときの確認なし・分割しても複製しない・表でないあいだも部品を持ち続ける
 * (表に戻るたびに取り直すのは部品の側)。
 */
const BRANCHES_KIND: ContentKindDefinition<BranchesContent> = {
	kind: 'branches',
	title: () => BRANCHES_TAB_TITLE,
	tooltip: () => null,
	replaceable: () => false,
	onSplit: 'empty',
	closeConfirm: () => 'none',
	whenHidden: () => 'keep',
	keepMounted: true,
	movesToNewWindow: true,
	reportsProgramStatus: false
};

/** 要件130 契約2 の 2: Keyboard Shortcuts のタブの見出し(Help ▸ Keyboard Shortcuts と同じ)。 */
export const KEYBOARD_SHORTCUTS_TAB_TITLE = 'Keyboard Shortcuts';

/**
 * 要件130 契約2: 文書の横に並べて見るので置き換えない・閉じるときの確認なし・分割しても複製しない・表でないあいだも部品を
 * 持ち続ける(絞り込みとスクロールが残る)。新しい窓へは移さない(そこで Command + / を押せば開く)。
 */
const SHORTCUTS_KIND: ContentKindDefinition<ShortcutsContent> = {
	kind: 'shortcuts',
	title: () => KEYBOARD_SHORTCUTS_TAB_TITLE,
	tooltip: () => null,
	replaceable: () => false,
	onSplit: 'empty',
	closeConfirm: () => 'none',
	whenHidden: () => 'keep',
	keepMounted: true,
	movesToNewWindow: false,
	reportsProgramStatus: false
};

/** 登録簿。キー=種類。document・empty・terminal・web・tmux・branches・claude-attach・shortcuts(要件77 が足す)。 */
export const CONTENT_KINDS: { [K in ContentKind]: ContentKindDefinition<Extract<TabContent, { kind: K }>> } = {
	document: DOCUMENT_KIND,
	empty: EMPTY_KIND,
	terminal: TERMINAL_KIND,
	web: WEB_KIND,
	tmux: TMUX_KIND,
	branches: BRANCHES_KIND,
	'claude-attach': CLAUDE_ATTACH_KIND,
	shortcuts: SHORTCUTS_KIND
};

/** 表の行(知らない kind は throw=表に無いものはタブに入れない)。 */
export function kindOf(content: TabContent): ContentKindDefinition {
	const row = (CONTENT_KINDS as Record<string, ContentKindDefinition | undefined>)[content?.kind];
	if (!row || !Object.hasOwn(CONTENT_KINDS, content.kind)) {
		throw new Error(`unknown tab content kind: ${String(content?.kind)}`);
	}
	return row;
}

/** 復元の読み込みが中身を受け入れるか(契約19 の 3)。 */
export function isTabContent(value: unknown): value is TabContent {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const kind = (value as { kind?: unknown }).kind;
	if (kind === 'document') {
		const uri = (value as { uri?: unknown }).uri;
		return typeof uri === 'string' && uri.length > 0;
	}
	if (kind === 'web') {
		const url = (value as { url?: unknown }).url;
		return typeof url === 'string' && url.startsWith('https://');
	}
	if (kind === 'tmux') {
		const { session, host } = value as { session?: unknown; host?: unknown };
		return isTmuxSessionName(session) && (!Object.hasOwn(value, 'host') || isTmuxHost(host));
	}
	if (kind === 'claude-attach') {
		const { sessionId, name } = value as { sessionId?: unknown; name?: unknown };
		return isClaudeAttachId(sessionId) && isTmuxSessionName(name);
	}
	return kind === 'empty' || kind === 'terminal' || kind === 'branches' || kind === 'shortcuts';
}

export function contentTitle(content: TabContent): string {
	return kindOf(content).title(content);
}

export function contentTooltip(content: TabContent): string | null {
	return kindOf(content).tooltip(content);
}

export function isReplaceable(content: TabContent, ctx: ContentContext): boolean {
	return kindOf(content).replaceable(content, ctx);
}

export function closeConfirmOf(content: TabContent, ctx: ContentContext): CloseConfirm {
	return kindOf(content).closeConfirm(content, ctx);
}

export function hiddenPolicyOf(content: TabContent): HiddenPolicy {
	return kindOf(content).whenHidden(content);
}

/** 表でないあいだも部品を持ち続ける種類か(契約16)。 */
export function keepsMounted(content: TabContent): boolean {
	return kindOf(content).keepMounted;
}

/** document なら uri、ほかは null。 */
export function documentUriOf(content: TabContent): string | null {
	return content.kind === 'document' ? content.uri : null;
}

/**
 * 同じ種類で、document なら同じ uri・tmux なら同じマシンの同じセッション名・claude-attach なら同じ sessionId。terminal どうしは別の
 * セッションなので false。
 */
export function sameContent(a: TabContent, b: TabContent): boolean {
	if (a.kind !== b.kind) return false;
	if (a.kind === 'document' && b.kind === 'document') return a.uri === b.uri;
	if (a.kind === 'tmux' && b.kind === 'tmux') return a.session === b.session && a.host === b.host;
	if (a.kind === 'claude-attach' && b.kind === 'claude-attach') return a.sessionId === b.sessionId;
	if (a.kind === 'terminal' || a.kind === 'web') return false;
	return true;
}
