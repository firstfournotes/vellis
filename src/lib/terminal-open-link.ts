/**
 * 要件76 ステージ2(AC-76-32・AC-76-35): ターミナルのリンクの計画(`resolveTerminalLink` の値)を受けて開く。
 *
 * 規則は要件60 の Go to Path(`revealPath` の inside / outside / dotted)に揃える。違いは 3 つ:
 * - フォルダはツリーで表示するだけ(最初のファイルを開かない)。Explorer を出してその行へ運ぶ(`revealInTree`)
 * - ファイルは要件92 の開き方(`openFile`=ページの openForDisplay → workspace.openDocument(doc, 'new-tab'))。今のタブを
 *   置き換えないので未保存の確認は要らない
 * - 知らせは `notify`(ページは alert)。Go to のバーはターミナルのタブには描かれない
 *
 * 行と桁は CodeMirror の面で出る種類(`detectFileType === 'text'`)のときだけ `openFile` に渡す。新しい窓には渡さない。
 * Tauri・stores・xterm.js に依存しない(手段はすべて deps)。ターミナルには触れない。reject しない。
 */
import type { TextPosition } from '../editor/line-position';
import {
	GO_TO_BROKEN_LINK_MESSAGE,
	GO_TO_NOT_FOUND_MESSAGE,
	matchEntry,
	mergeExpanded,
	normalizeSegments,
	parseUri,
	startsWithSegments,
	stripTrailingSlashes,
	type GoToEntry,
} from './go-to-path';
import { openFileFailedMessage } from './open-document';
import { openInNewWindowFailedMessage } from './open-in-new-window';
import type { TerminalLinkPlan } from './terminal-links';

export interface TerminalOpenLinkDeps {
	/** 窓の root(file:// か ssh://)。クリックしたときの windowState.root。 */
	rootUri: string;
	/** 既存の list_dir。reject は「見つからない」。 */
	listDir(uri: string): Promise<GoToEntry[]>;
	/** 降りながら得た一覧を覚える(ツリーの行を生やす=Go to と同じ)。 */
	setChildEntries(uri: string, entries: GoToEntry[]): void;
	getExpandedDirs(): string[];
	/** 展開の差し替え(既存の展開は閉じない=足すだけで渡す)。 */
	setExpandedDirs(uris: string[]): void;
	selectTreeItem(uri: string): void;
	/** Explorer を出してその行へ運ぶ。 */
	revealInTree(uri: string): void | Promise<void>;
	/** 要件92 の開き方。位置があればその行へ跳ぶ頼みを積む。 */
	openFile(uri: string, position: TextPosition | null): Promise<void>;
	/** 新しい窓(要件59 と同じ引数)。 */
	newWindow(args: { path: string | null; root: string; expandedDirs: [] }): Promise<unknown>;
	/** 既存の detectFileType。 */
	detectFileType(name: string): string;
	/** 知らせる。1 回の開く操作で高々 1 回。 */
	notify(message: string): void;
}

type Located = { line?: number; column?: number };

/** 行の指定(行が無ければ null)。 */
function positionOf(plan: Located): TextPosition | null {
	if (plan.line === undefined) return null;
	return plan.column === undefined ? { line: plan.line } : { line: plan.line, column: plan.column };
}

function nameOf(uri: string): string {
	return uri.slice(uri.lastIndexOf('/') + 1);
}

/** CodeMirror の面(コードのファイルと plain text)で出る種類のときだけ位置を渡す(Markdown・画像・PDF・HTML は先頭から)。 */
function positionFor(name: string, plan: Located, deps: TerminalOpenLinkDeps): TextPosition | null {
	return deps.detectFileType(name) === 'text' ? positionOf(plan) : null;
}

/** 当たった行がリンク切れなら知らせて true。 */
function stopIfBrokenLink(entry: GoToEntry, deps: TerminalOpenLinkDeps): boolean {
	if (entry.link?.broken !== true) return false;
	deps.notify(GO_TO_BROKEN_LINK_MESSAGE);
	return true;
}

async function openFileOrNotify(uri: string, position: TextPosition | null, deps: TerminalOpenLinkDeps, failure: (err: unknown) => string) {
	try {
		await deps.openFile(uri, position);
	} catch (err) {
		deps.notify(failure(err));
	}
}

async function newWindowOrNotify(args: { path: string | null; root: string; expandedDirs: [] }, deps: TerminalOpenLinkDeps) {
	try {
		await deps.newWindow(args);
	} catch (err) {
		deps.notify(openInNewWindowFailedMessage(err));
	}
}

/** root の配下で、uri の root からの相対のセグメント(配下でなければ null)。 */
function relativeSegments(uri: string, rootUri: string): string[] | null {
	const root = parseUri(stripTrailingSlashes(rootUri));
	const target = parseUri(uri);
	if (!root || !target) return null;
	if (root.scheme.toLowerCase() !== target.scheme.toLowerCase() || root.authority !== target.authority) return null;
	const rootSegments = normalizeSegments(root.path);
	const segments = normalizeSegments(target.path);
	if (!startsWithSegments(segments, rootSegments)) return null;
	return segments.slice(rootSegments.length);
}

/**
 * `.` 始まりのセグメントを含むパス(一覧に出ないことがある=Go to Path の dotted)。目的地を 1 回 list_dir して、
 * 通ればフォルダ → そのフォルダを root にした新しい窓。通らなければファイルとして開いてみる(開けなければ「見つからない」)。
 */
async function openDotted(uri: string, plan: Located, deps: TerminalOpenLinkDeps): Promise<void> {
	try {
		await deps.listDir(uri);
	} catch {
		const name = nameOf(uri);
		if (deps.detectFileType(name) === 'binary') {
			deps.notify(GO_TO_NOT_FOUND_MESSAGE);
			return;
		}
		await openFileOrNotify(uri, positionFor(name, plan, deps), deps, () => GO_TO_NOT_FOUND_MESSAGE);
		return;
	}
	await newWindowOrNotify({ path: null, root: uri, expandedDirs: [] }, deps);
}

/** root の配下: root から 1 階層ずつ降りて名前を照合する(Go to Path の revealInside と同じ)。 */
async function openInside(segments: string[], plan: Located, deps: TerminalOpenLinkDeps): Promise<void> {
	let dirUri = stripTrailingSlashes(deps.rootUri);
	const ancestors: string[] = [];
	let match: GoToEntry | null = null;

	for (let i = 0; i < segments.length; i++) {
		let entries: GoToEntry[];
		try {
			entries = await deps.listDir(dirUri);
		} catch {
			deps.notify(GO_TO_NOT_FOUND_MESSAGE);
			return;
		}
		deps.setChildEntries(dirUri, entries);
		const found = matchEntry(entries, segments[i] as string);
		if (!found) {
			deps.notify(GO_TO_NOT_FOUND_MESSAGE);
			return;
		}
		if (stopIfBrokenLink(found, deps)) return;
		if (i === segments.length - 1) {
			match = found;
			break;
		}
		if (found.kind !== 'dir') {
			deps.notify(GO_TO_NOT_FOUND_MESSAGE);
			return;
		}
		ancestors.push(found.uri);
		dirUri = found.uri;
	}
	if (!match) return;

	if (match.kind === 'dir') {
		// フォルダ=ツリーで表示する(そのフォルダも一覧して行を生やす。最初のファイルは開かない)
		let children: GoToEntry[];
		try {
			children = await deps.listDir(match.uri);
		} catch {
			deps.notify(GO_TO_NOT_FOUND_MESSAGE);
			return;
		}
		deps.setChildEntries(match.uri, children);
		await showInTree(match.uri, [...ancestors, match.uri], deps);
		return;
	}

	if (deps.detectFileType(match.name) === 'binary') {
		// 開けない種類はツリーのクリックと同じく開かない。ツリーでその行を選んで見せる
		await showInTree(match.uri, ancestors, deps);
		return;
	}
	await openFileOrNotify(match.uri, positionFor(match.name, plan, deps), deps, openFileFailedMessage);
}

async function showInTree(uri: string, expand: string[], deps: TerminalOpenLinkDeps): Promise<void> {
	deps.setExpandedDirs(mergeExpanded(deps.getExpandedDirs(), expand));
	deps.selectTreeItem(uri);
	await deps.revealInTree(uri);
}

/** root の外: 親を 1 回 list_dir して照合し、新しい窓(Go to Path の revealOutside と同じ)。行は渡さない。 */
async function openOutside(plan: { parentUri: string; name: string }, deps: TerminalOpenLinkDeps): Promise<void> {
	let entries: GoToEntry[];
	try {
		entries = await deps.listDir(plan.parentUri);
	} catch {
		deps.notify(GO_TO_NOT_FOUND_MESSAGE);
		return;
	}
	const found = matchEntry(entries, plan.name);
	if (!found) {
		deps.notify(GO_TO_NOT_FOUND_MESSAGE);
		return;
	}
	if (stopIfBrokenLink(found, deps)) return;
	const args =
		found.kind === 'dir'
			? { path: null, root: found.uri, expandedDirs: [] as [] }
			: {
					path: deps.detectFileType(found.name) === 'binary' ? null : found.uri,
					root: plan.parentUri,
					expandedDirs: [] as [],
				};
	await newWindowOrNotify(args, deps);
}

/** ターミナルのリンクを開く。見つからない・開けないときは既存の文言を 1 回知らせる。reject しない。 */
export async function openTerminalLink(plan: TerminalLinkPlan, deps: TerminalOpenLinkDeps): Promise<void> {
	try {
		if (plan.kind === 'not-found') {
			deps.notify(GO_TO_NOT_FOUND_MESSAGE);
			return;
		}
		if (plan.kind === 'outside') {
			// Go to Path と同じく、`.` 始まりの名前を含むパス(`~/.zshrc`)は親の一覧に出ないことがあるので dotted の規則
			const parsed = parseUri(plan.uri);
			const segments = parsed ? normalizeSegments(parsed.path) : [];
			if (segments.some((s) => s.startsWith('.'))) await openDotted(plan.uri, plan, deps);
			else await openOutside(plan, deps);
			return;
		}
		const relative = relativeSegments(plan.uri, deps.rootUri);
		if (relative === null) {
			deps.notify(GO_TO_NOT_FOUND_MESSAGE);
			return;
		}
		// root 自身はツリーに行が無いので何もしない(Go to Path と同じ)
		if (relative.length === 0) return;
		if (relative.some((s) => s.startsWith('.'))) await openDotted(plan.uri, plan, deps);
		else await openInside(relative, plan, deps);
	} catch {
		// 注入した手段の思わぬ失敗(revealInTree・setExpandedDirs など)でも reject しない。何も知らせない(生のエラーは出さない)
	}
}
