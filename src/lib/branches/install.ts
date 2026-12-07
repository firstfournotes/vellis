/**
 * ブランチのツリーからの Install(要件96 契約6)の Web 側: 入れる前の確認と、終了の関門の答え。
 *
 * - 確認は plugin-dialog の `message`(`ask` は使わない=AC-769-1)。答えが 'Install' のときだけ進む。閉じる・例外は Cancel と同じ
 * - 終了の関門: 保存していない文書を 1 つずつ Save / Don't Save / Cancel で聞く。1 つでも Cancel(か保存の失敗)なら proceed=false。
 *   proceed のときだけ sessionStorage の生の文字列を添える(Rust は中身を見ない)
 */
import { message } from '@tauri-apps/plugin-dialog';
import { WORKSPACE_STORAGE_KEY } from '$lib/layout/workspace-persist';
import { RELOAD_STATE_STORAGE_KEY } from '$lib/reload-state';

export const INSTALL_MESSAGE = 'Vellis will quit, replace /Applications/vellis.app with this build, and open again.';
export const INSTALL_BUTTON = 'Install';
export const INSTALL_CANCEL = 'Cancel';

/** Rust の BRANCHES_INSTALL_PROGRESS_EVENT と同じ綴り。payload = { attempt, stage, message }。 */
export const BRANCHES_INSTALL_PROGRESS_EVENT = 'branches_install_progress';
/** Rust の BRANCHES_INSTALL_GATE_EVENT と同じ綴り。payload = { attempt }。 */
export const BRANCHES_INSTALL_GATE_EVENT = 'branches_install_gate';

export type InstallTarget = { kind: 'dev'; tag: string } | { kind: 'release'; tag: string };

export interface InstallProgress {
	attempt: string;
	stage: string;
	message: string;
}

export function installTitle(name: string): string {
	return `Install ${name}?`;
}

export async function askToInstall(name: string): Promise<boolean> {
	try {
		const answer: unknown = await message(INSTALL_MESSAGE, {
			title: installTitle(name),
			kind: 'warning',
			buttons: { ok: INSTALL_BUTTON, cancel: INSTALL_CANCEL }
		});
		return answer === INSTALL_BUTTON;
	} catch {
		return false;
	}
}

/** 確認が true のときだけ run(target)。target は kind と tag だけ(契約8 の 1)。 */
export async function confirmAndInstall(
	name: string,
	target: InstallTarget,
	run: (target: InstallTarget) => Promise<unknown>,
	ask: (name: string) => Promise<boolean> = askToInstall
): Promise<boolean> {
	if (!(await ask(name))) return false;
	await run({ kind: target.kind, tag: target.tag } as InstallTarget);
	return true;
}

/**
 * The window answers the install gate without its session snapshots only when it shows the root picker it cannot go back
 * from (the launch picker). A Dashboard opened with Go ▸ Dashboard (`returnable`) still has its root and tabs (契約6 の 5・判断 28).
 */
export function isRootlessForInstall(picker: { open: boolean; returnable: boolean }): boolean {
	return picker.open && !picker.returnable;
}

export type GateAnswer = { proceed: boolean; workspace: string | null; reloadState: string | null };

const CANCELLED: GateAnswer = { proceed: false, workspace: null, reloadState: null };

function read(storage: Pick<Storage, 'getItem'>, key: string): string | null {
	try {
		return storage.getItem(key);
	} catch {
		return null;
	}
}

export async function answerInstallGate(deps: {
	dirtyUris: string[];
	askUnsaved: (uri: string) => Promise<'save' | 'discard' | 'cancel'>;
	save: (uri: string) => Promise<void>;
	storage: Pick<Storage, 'getItem'>;
	/** The window shows the root picker: its session snapshots belong to an earlier root and are not sent. */
	rootless?: boolean;
}): Promise<GateAnswer> {
	for (const uri of deps.dirtyUris) {
		let choice: 'save' | 'discard' | 'cancel';
		try {
			choice = await deps.askUnsaved(uri);
		} catch {
			return { ...CANCELLED };
		}
		if (choice === 'cancel') return { ...CANCELLED };
		if (choice === 'save') {
			try {
				await deps.save(uri);
			} catch {
				return { ...CANCELLED };
			}
		}
	}
	if (deps.rootless) return { proceed: true, workspace: null, reloadState: null };
	return {
		proceed: true,
		workspace: read(deps.storage, WORKSPACE_STORAGE_KEY),
		reloadState: read(deps.storage, RELOAD_STATE_STORAGE_KEY)
	};
}
