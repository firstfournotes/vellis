/**
 * 要件134 契約1・7・8: この窓の tmux のタブのマシンを Rust の見張り(`src-tauri/src/background_tabs.rs`)に知らせる。
 *
 * tmux のタブは初めて表になったときに attach し、ssh が切れてもタブは残る。だから見張るマシンは、付いているターミナルでなく
 * タブの中身で決める。やり方は `tab-state.ts` と同じ(窓がイベントで知らせる。Tauri command は足さない)。
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { Workspace } from './tabs';

/** 窓 → Rust。background_tabs.rs の `TMUX_TAB_MACHINES_EVENT` と同じ綴り。 */
export const TMUX_TAB_MACHINES_EVENT = 'tmux_tab_machines';

export interface TmuxTabMachines {
	/** この Mac の tmux のタブがある。 */
	local: boolean;
	/** ほかのマシンのタブの host(名前順・重なりなし)。 */
	hosts: string[];
}

/** tmux のタブのマシン(attach したかは見ない)。 */
export function tmuxTabMachines(tabs: Workspace['tabs']): TmuxTabMachines {
	let local = false;
	const hosts = new Set<string>();
	for (const { content } of Object.values(tabs)) {
		if (content.kind !== 'tmux') continue;
		if (content.host === undefined) local = true;
		else hosts.add(content.host);
	}
	return { local, hosts: [...hosts].sort() };
}

/**
 * タブが変わるたびに呼ぶ関数を作る。最初の 1 回は必ず、次からはマシンが変わったときだけ知らせる。
 *
 * Tauri の emit は届く順が決まらないので、1 つずつ送り、待つあいだの変化は最後の一覧だけを送る。届かなかった知らせ(Tauri の外など)は
 * 黙って捨て、次に呼ばれたときに送り直す。
 */
export function tmuxTabMachinesReporter(): (tabs: Workspace['tabs']) => void {
	/** 届いた最後の一覧。 */
	let told: string | null = null;
	let latest: TmuxTabMachines;
	let sending = false;

	async function send(): Promise<void> {
		sending = true;
		while (JSON.stringify(latest) !== told) {
			const machines = latest;
			try {
				const win = getCurrentWindow();
				await win.emit(TMUX_TAB_MACHINES_EVENT, { label: win.label, ...machines });
				told = JSON.stringify(machines);
			} catch {
				// 待つあいだに呼ばれていれば、その一覧を送る。
				if (latest === machines) break;
			}
		}
		sending = false;
	}

	return (tabs) => {
		latest = tmuxTabMachines(tabs);
		if (!sending) void send();
	};
}
