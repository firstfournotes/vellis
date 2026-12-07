/**
 * ブランチのツリーの右クリックの項目(要件96 契約5)。
 *
 * - 開発版が無いブランチの Install は「灰色」でなく「無い」。古い開発版が無ければ Install Older Build も無い
 * - gh が使えない → Install と PR の項目は無い(ツリーだけ=契約4 の 4)
 * - 公開版の Install は installable のときだけ
 */
import type { BranchRow, BuildMark, ReleaseMark } from './model';

export type BranchMenuItemId =
	| 'install'
	| 'install-older'
	| `install-older:${string}`
	| 'open-pr'
	| 'open-branch'
	| 'copy-name'
	| 'install-release'
	| 'open-release';

export interface BranchMenuItem {
	id: BranchMenuItemId;
	label: string;
	children?: BranchMenuItem[];
}

/** 配布のリポジトリ(公開版の置き場)。 */
const PUBLIC_RELEASES_URL = 'https://github.com/firstfournotes/vellis/releases/tag/';

export function installLabel(name: string, installed: boolean): string {
	return `${installed ? 'Reinstall' : 'Install'} ${name}`;
}

function olderItem(build: BuildMark): BranchMenuItem {
	return { id: `install-older:${build.tag}`, label: installLabel(build.name, build.installed) };
}

export function buildBranchMenu(row: BranchRow, gh: boolean): BranchMenuItem[] {
	const items: BranchMenuItem[] = [];
	if (gh && row.build) {
		items.push({ id: 'install', label: installLabel(row.build.name, row.build.installed) });
		if (row.olderBuilds.length > 0) {
			items.push({ id: 'install-older', label: 'Install Older Build', children: row.olderBuilds.map(olderItem) });
		}
	}
	if (gh && row.pr) items.push({ id: 'open-pr', label: 'Open Pull Request on Web' });
	items.push({ id: 'open-branch', label: 'Open Branch on Web' });
	items.push({ id: 'copy-name', label: 'Copy Branch Name' });
	return items;
}

export function buildReleaseMenu(mark: ReleaseMark): BranchMenuItem[] {
	const items: BranchMenuItem[] = [];
	if (mark.installable) items.push({ id: 'install-release', label: installLabel(`Vellis ${mark.tag}`, mark.installed) });
	items.push({ id: 'open-release', label: 'Open Release on Web' });
	return items;
}

/** `<repo>/tree/<名前>`。名前の `/` はそのまま、ほかは encodeURIComponent。 */
export function branchWebUrl(repoWebUrl: string, name: string): string {
	const repo = repoWebUrl.replace(/\/+$/, '');
	return `${repo}/tree/${name.split('/').map(encodeURIComponent).join('/')}`;
}

export function releaseWebUrl(tag: string): string {
	return `${PUBLIC_RELEASES_URL}${encodeURIComponent(tag)}`;
}
