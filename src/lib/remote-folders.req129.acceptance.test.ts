/**
 * 要件129 の受け入れテスト — リモートのフォルダを選ぶシートの値と純関数(docs/requirements/req-129.md 契約1 の 3・契約2・
 * AC-129-2・AC-129-3・AC-129-6 の TS の側。unit プロジェクト)。
 *
 * 画面の配線(Dashboard の `on <host>`・Select Folder… のシート・区画 TMUX が無いこと)は
 * `src/components/Dashboard.req129.wiring.test.ts`、ページの配線は `src/lib/req129.page-wiring.acceptance.test.ts`、
 * Rust(開く窓を決める純関数・窓の結びつき・`list_remote_folders`)は `src-tauri/tests/acceptance_req129.rs`。
 *
 * ## 公開の形(implementer はこれに合わせる=test-writer 決定 2026-12-22)
 * 新しいファイル `src/lib/remote-folders.ts`(値と純関数だけ。IPC・保存・ネットワークを持たない):
 * - `export const LIST_REMOTE_FOLDERS_COMMAND = 'list_remote_folders'`(Rust の `remote_folders::LIST_REMOTE_FOLDERS_COMMAND` と同じ綴り)
 * - `export const REMOTE_FOLDER_START_PATH = '~'`(シートが最初に読むパス。Rust がホーム〔分からなければつないで読んだホーム〕に直す)
 * - `export type DashboardMachine = { host: string; home: string | null }`(Rust の `DashboardMachine` の JSON の形。`init_window` の
 *   `dashboard_machine`)
 * - `export type RemoteFolders = { path: string; folders: string[] }`(`list_remote_folders` の答え。path は直した絶対パス・
 *   folders は Rust が選んで並べたフォルダの名前)
 * - `export function dashboardMachineLabel(host: string): string`= `on <host>`
 * - `export function remoteFolderSheetTitle(host: string): string`= `Select Folder on <host>`
 * - `export function remoteFolderChild(path: string, name: string): string`= 下へ入るパス(`/` の下は `/<name>`・ほかは `<path>/<name>`)
 * - `export function remoteFolderParent(path: string): string | null`= 上のパス(`/` なら null=上へ行けない)
 * - `export function remoteFolderRootUri(host: string, path: string): string`= `ssh://<host><path>`(Open で開く root)
 * - `export function remoteFolderFailedMessage(err: unknown): string`= シートの 1 行の英語。`openFolderFailedMessage`
 *   (`Could not open the folder: ${err}`)と同じ言葉で、理由の改行と空白の並びを 1 つの空白にし、制御文字を外し、前後の空白を削る
 *   (リモートの答えを信頼しない入力として扱う=契約4 の 1)
 *
 * ## 赤の源
 * `./remote-folders` が無いので import で赤(未実装)。Rust の定数も無い。
 *
 * ## 判断の記録(test-writer 2026-12-22)
 * - シートの知らせの言葉は Dashboard の今の知らせ(`Could not open the folder: …`)にそろえ、理由は Rust の答え(ssh の provider の
 *   言葉)をそのまま 1 行にして続ける(契約2 の 6「今の ssh の知らせの言葉にそろえる」)
 * - パスの組み立て(下へ・上へ)はフロントの純関数、`~` とその並び・`.`・`..` の直しは Rust(`remote_folder_path`)。フロントは
 *   `~` を自分で直さない(ホームを知らないことがある=契約2 の 3)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	LIST_REMOTE_FOLDERS_COMMAND,
	REMOTE_FOLDER_START_PATH,
	dashboardMachineLabel,
	remoteFolderChild,
	remoteFolderFailedMessage,
	remoteFolderParent,
	remoteFolderRootUri,
	remoteFolderSheetTitle,
	type DashboardMachine,
	type RemoteFolders,
} from './remote-folders';
import { openFolderFailedMessage } from './root-picker';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => {
	try {
		return readFileSync(resolve(REPO_ROOT, rel), 'utf8');
	} catch {
		return '';
	}
};

describe('AC-129-2・契約1 の 3: どのマシンの Dashboard かの 1 行', () => {
	it('on <host>(Machines に書いたまま)', () => {
		expect(dashboardMachineLabel('mac-mini')).toBe('on mac-mini');
		expect(dashboardMachineLabel('me@gpu.example:2222')).toBe('on me@gpu.example:2222');
	});

	it('DashboardMachine の形は host と home(home は null になれる)', () => {
		const known: DashboardMachine = { host: 'mac-mini', home: '/Users/me' };
		const unknown: DashboardMachine = { host: 'build-box', home: null };
		expect(Object.keys(known).sort()).toEqual(['home', 'host']);
		expect(unknown.home).toBeNull();
	});
});

describe('AC-129-3・契約2 の 2・3・5: シートの題・最初のパス・command', () => {
	it('題は Select Folder on <host>', () => {
		expect(remoteFolderSheetTitle('mac-mini')).toBe('Select Folder on mac-mini');
		expect(remoteFolderSheetTitle('alice@nas:2222')).toBe('Select Folder on alice@nas:2222');
	});

	it('最初はホーム(~ を Rust が直す)', () => {
		expect(REMOTE_FOLDER_START_PATH).toBe('~');
	});

	it('command の名前は list_remote_folders で、Rust の定数と同じ綴り', () => {
		expect(LIST_REMOTE_FOLDERS_COMMAND).toBe('list_remote_folders');
		const rust = read('src-tauri/src/remote_folders.rs');
		expect(rust, 'src-tauri/src/remote_folders.rs defines the same constant').toContain(
			'pub const LIST_REMOTE_FOLDERS_COMMAND: &str = "list_remote_folders";',
		);
	});

	it('答えの形は path と folders', () => {
		const answer: RemoteFolders = { path: '/home/me', folders: ['docs', 'src'] };
		expect(Object.keys(answer).sort()).toEqual(['folders', 'path']);
	});
});

describe('AC-129-3・契約2 の 2: 下へ・上へ', () => {
	it('下へ: <path>/<name>。/ の下は /<name>', () => {
		expect(remoteFolderChild('/home/me', 'src')).toBe('/home/me/src');
		expect(remoteFolderChild('/', 'srv')).toBe('/srv');
		expect(remoteFolderChild('/home/me', 'my notes')).toBe('/home/me/my notes');
		expect(remoteFolderChild('/home/me', '由谷')).toBe('/home/me/由谷');
	});

	it('上へ: 最後の部品を外す。/ の上は無い(null)', () => {
		expect(remoteFolderParent('/home/me/src')).toBe('/home/me');
		expect(remoteFolderParent('/home')).toBe('/');
		expect(remoteFolderParent('/')).toBeNull();
	});

	it('下へ入って上へ戻ると元のパス', () => {
		for (const path of ['/', '/home', '/home/me', '/srv/app data']) {
			expect(remoteFolderParent(remoteFolderChild(path, 'x'))).toBe(path);
		}
	});
});

describe('AC-129-3・契約2 の 4: Open で開く root', () => {
	it('ssh://<host><path>', () => {
		expect(remoteFolderRootUri('mac-mini', '/Users/me/work')).toBe('ssh://mac-mini/Users/me/work');
		expect(remoteFolderRootUri('alice@nas:2222', '/home/alice')).toBe('ssh://alice@nas:2222/home/alice');
		expect(remoteFolderRootUri('mac-mini', '/')).toBe('ssh://mac-mini/');
	});
});

describe('AC-129-3・契約2 の 6: 読めないときの 1 行の英語', () => {
	it('Dashboard の知らせと同じ言葉で、理由を続ける', () => {
		const err = 'ssh: connect to host mac-mini port 22: Connection refused';
		expect(remoteFolderFailedMessage(err)).toBe(openFolderFailedMessage(err));
		expect(remoteFolderFailedMessage(err)).toBe('Could not open the folder: ssh: connect to host mac-mini port 22: Connection refused');
	});

	it('1 行にする(改行と空白の並びは 1 つの空白・制御文字は外す・前後の空白は削る)', () => {
		const message = remoteFolderFailedMessage('  Timed out.\n\nThe machine did not answer.\t\u001b[31mx\u0007  ');
		expect(message).toBe('Could not open the folder: Timed out. The machine did not answer. [31mx');
		expect(message).not.toMatch(/[\u0000-\u001f\u007f]/);
	});

	// 要件129 仕上げ(/security-review の指摘・オーケストレーターの決定 2026-12-22。契約4 の 1「リモートの名前は信頼しない入力」):
	// 文字の向きを変える書式の文字(bidi の制御。U+202A〜U+202E・U+2066〜U+2069・U+200E・U+200F・U+061C)も取り除く。
	// 理由の中のリモートの名前(`evil<RLO>gpj.exe`)が、知らせの中で違う並びに見えないようにする。
	const BIDI_CONTROLS = [
		'\u202A', '\u202B', '\u202C', '\u202D', '\u202E', // LRE・RLE・PDF・LRO・RLO
		'\u2066', '\u2067', '\u2068', '\u2069', // LRI・RLI・FSI・PDI
		'\u200E', '\u200F', // LRM・RLM
		'\u061C', // ALM
	];

	it('bidi の向き制御を 1 つずつ取り除く(名前の途中・理由の先頭と末尾)', () => {
		for (const c of BIDI_CONTROLS) {
			const code = `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
			expect(remoteFolderFailedMessage(`No such folder: /home/me/evil${c}gpj.exe`), code).toBe(
				'Could not open the folder: No such folder: /home/me/evilgpj.exe',
			);
			expect(remoteFolderFailedMessage(`${c}Timed out.${c}`), code).toBe('Could not open the folder: Timed out.');
		}
	});

	it('全部を並べても、Error の message でも取り除く。日本語などほかの文字はそのまま', () => {
		const all = BIDI_CONTROLS.join('');
		expect(remoteFolderFailedMessage(`Permission${all} denied`)).toBe('Could not open the folder: Permission denied');
		expect(remoteFolderFailedMessage(new Error(`読めません${all}: /srv/由谷`))).toBe('Could not open the folder: 読めません: /srv/由谷');
		const message = remoteFolderFailedMessage(`a${all}b\u202Ec\u2067d`);
		expect(message).toBe('Could not open the folder: abcd');
		expect(message).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/);
	});
});

describe('AC-129-6: 足した TS に要件94 AC-94-12 の禁止の文字列が無い・IPC・保存・ネットワークを持たない', () => {
	it('src/lib/remote-folders.ts', () => {
		const src = read('src/lib/remote-folders.ts');
		expect(src.length, 'src/lib/remote-folders.ts exists').toBeGreaterThan(0);
		for (const needle of [
			'.claude', '.codex', '.credentials', 'oauth', 'api.anthropic.com', 'keychain', 'Keychain',
			'fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'indexedDB', 'invoke(', 'listen(', '@tauri-apps',
		]) {
			expect(src, `remote-folders.ts must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
	});
});
