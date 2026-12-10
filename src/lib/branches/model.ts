/**
 * ブランチのツリーのタブ(要件96)の Web 側の型と文言・マージ済みの絞り込み・Show Merged の記憶。
 *
 * 型は Rust(`src-tauri/src/branches/mod.rs` と `commands/branches.rs`)の camelCase と同じ欄。文言は Rust と同じ綴り
 * (acceptance_req96.rs が照らす)。マージ済みの絞り込みは Web 側(Rust の行は merged の真偽を持って全部返す)。
 */

export const BRANCHES_NO_MAIN_MESSAGE = 'No main branch was found.';
export const BRANCHES_FETCH_FAILED_MESSAGE = 'Could not fetch from origin. Showing local information.';
export const BRANCHES_FETCH_SKIPPED_MESSAGE = 'Fetch was skipped because this repository sets its own commands.';
export const BRANCHES_GIT_NOT_INSTALLED_MESSAGE = 'git is not installed.';
export const BRANCHES_NOT_A_REPOSITORY_MESSAGE = 'This folder is not a git repository.';
export const BRANCHES_REMOTE_ROOT_MESSAGE = 'Branches are not available for remote folders.';
export const GH_NOT_INSTALLED_MESSAGE = 'gh is not installed. Pull requests and builds are not shown.';
export const GH_NOT_LOGGED_IN_MESSAGE = 'gh is not logged in. Pull requests and builds are not shown.';
export const GH_NOT_GITHUB_MESSAGE = 'The remote is not on GitHub. Pull requests and builds are not shown.';

/** Show Merged の記憶(localStorage。窓をまたいで同じ)。 */
export const SHOW_MERGED_STORAGE_KEY = 'vellis.branches.show-merged';

export interface PrInfo {
	number: number;
	url: string;
}

/** 開発版 1 つ(gh の release)。stale=ブランチにその後の commit がある・installed=今 /Applications に入っている。 */
export interface BuildMark {
	tag: string;
	name: string;
	createdAt: number;
	stale: boolean;
	installed: boolean;
}

/** 幹にある公開の版のタグ。installable=Vellis のリポジトリで gh の公開版の一覧にある。 */
export interface ReleaseMark {
	tag: string;
	sha: string;
	installed: boolean;
	installable: boolean;
	webUrl: string | null;
}

export interface TrunkInfo {
	name: string;
	fullRef: string;
	sha: string;
}

/** ブランチ 1 本(Rust の BranchRow)。 */
export interface BranchRow {
	name: string;
	tip: string;
	ahead: number;
	behind: number;
	base: string;
	baseSubject: string;
	baseCommittedAt: number;
	committedAt: number;
	merged: boolean;
	parent: string | null;
	localOnly: boolean;
	remoteOnly: boolean;
	localAhead: number;
	localBehind: number;
	pr: PrInfo | null;
	build: BuildMark | null;
	olderBuilds: BuildMark[];
	installed: boolean;
	webUrl: string | null;
	/** 先頭(tip)のコミットの件名(段階2 契約12 の 4)。 */
	subject: string;
	/**
	 * 本当の出元=幹から最初に分かれた所(ステージ3 契約14 の 2)。無い・空なら base として扱う(古い形の答え=契約15 の 7)。
	 */
	origin?: string;
	/** main を取り込んだ所(2 番目の親の SHA。新しい順・契約14 の 1・3)。無ければ空として扱う(契約15 の 7)。 */
	trunkMerges?: string[];
}

/**
 * 幹の点(段階2 契約12 の 4。Rust の TrunkPoint)。新しい順。gapAfter=この点と次の点の間の幹の first-parent のコミットの数。
 * 最後の点・数えられない点(幹の first-parent の上に無い点とその直前の点)は null。
 */
export interface TrunkPoint {
	sha: string;
	subject: string;
	committedAt: number;
	gapAfter: number | null;
}

/** `branches_list` の答え。 */
export interface BranchesListing {
	available: boolean;
	repository: boolean;
	remote: boolean;
	gh: boolean;
	trunk: TrunkInfo | null;
	notices: string[];
	rows: BranchRow[];
	releases: ReleaseMark[];
	/** 幹の点の一覧(段階2 契約12 の 4)。 */
	trunkPoints: TrunkPoint[];
	installed: string | null;
	repoWebUrl: string | null;
}

/** `branches_fetch` の答え。 */
export interface FetchReport {
	fetched: boolean;
	notice: string | null;
}

/**
 * 契約3 の 1: 最後のコミットの日時の文字。この Mac の時刻で `YYYY-MM-DD HH:MM`(開発版の名前の括弧の中と同じ並び)。
 * 0 以下・有限の数でない → ''(描かない)。
 */
export function formatCommitTime(unixSeconds: number): string {
	if (typeof unixSeconds !== 'number' || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return '';
	const d = new Date(unixSeconds * 1000);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 契約2 の 3: showMerged=false なら merged を除く(並びは保つ)。いつも新しい配列。 */
export function visibleBranches(rows: BranchRow[], showMerged: boolean): BranchRow[] {
	return showMerged ? [...rows] : rows.filter((r) => !r.merged);
}

/** 'true' のときだけ true(無い・ほかの値・読めない → false=既定は隠す)。 */
export function loadShowMerged(storage: Pick<Storage, 'getItem'>): boolean {
	try {
		return storage.getItem(SHOW_MERGED_STORAGE_KEY) === 'true';
	} catch {
		return false;
	}
}

export function saveShowMerged(storage: Pick<Storage, 'setItem'>, value: boolean): void {
	try {
		storage.setItem(SHOW_MERGED_STORAGE_KEY, value ? 'true' : 'false');
	} catch {
		// 書けない(プライベートな保存・容量)ときは記憶しないだけ
	}
}

/** 積み重なりの順に並べた行(depth=親からの深さ)。 */
export interface StackedRow {
	row: BranchRow;
	depth: number;
}

/**
 * 契約2 の 5: 子は親の直後に深さ +1 で並ぶ。親が見えていない(絞り込みで隠れた・知らない)行は一番上の段。並びは rows の順を保つ。
 */
export function stackedRows(rows: BranchRow[]): StackedRow[] {
	const names = new Set(rows.map((r) => r.name));
	const children = new Map<string, BranchRow[]>();
	const roots: BranchRow[] = [];
	for (const r of rows) {
		if (r.parent !== null && r.parent !== r.name && names.has(r.parent)) {
			children.set(r.parent, [...(children.get(r.parent) ?? []), r]);
		} else {
			roots.push(r);
		}
	}
	const out: StackedRow[] = [];
	const seen = new Set<string>();
	const visit = (r: BranchRow, depth: number) => {
		if (seen.has(r.name)) return;
		seen.add(r.name);
		out.push({ row: r, depth });
		for (const c of children.get(r.name) ?? []) visit(c, depth + 1);
	};
	for (const r of roots) visit(r, 0);
	// 親をたどって輪になった行(Rust はそう返さないが)も落とさない。
	for (const r of rows) visit(r, 0);
	return out;
}
