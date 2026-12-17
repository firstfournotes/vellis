/**
 * 砂場(偽の道具で運転手 `scripts/gate-device/req74-gate.sh` を回すテスト)の共通の部品(Issue #1036)。
 * テストではない(vitest を import しない)。`src/lib/*.test.ts` からは `../../tests/support/gate-sandbox-kit`、
 * `private-tests/*.test.ts` からは `../tests/support/gate-sandbox-kit` で import する。
 * `private-tests/req74-gate.issue1026-ime-sheet.acceptance.test.ts`(#1026)も、取り込みの周回でこの部品に替えた。
 *
 * - ポート: 空きを運転手と同じ基準(lsof)で確かめてから選ぶ。たまたま使用中のポートを渡すと、運転手の `run_spec` が
 *   「port N is in use; refusing」で wdio の前に断る
 * - 失敗の文: stderr を切らない(頭にある断りの行を残す)
 */
import { spawnSync } from 'node:child_process';

/**
 * 既定の候補の範囲(両端を含む)。OS が自動で割り当てる範囲(macOS・IANA 49152〜65535、Linux の既定 32768〜60999)の外で、
 * 実機のゲートと E2E の既定のポート(4444〜4945 のあたり)とも重ならない。幅 10000 で、並んで走るテストのファイルどうしが
 * 同じポートを選びにくい。
 */
export const SANDBOX_PORT_MIN = 20_000;
export const SANDBOX_PORT_MAX = 29_999;

/** 既定で試す候補の数。2 つの空きを見つけるのに十分で、全部が使用中のときも lsof を呼ぶ回数が小さく収まる。 */
export const SANDBOX_PORT_TRIES = 20;

/** 砂場が運転手に渡す 2 つのポート(`VELLIS_GATE_PROXY_PORT`・`TAURI_WEBDRIVER_PORT`)。 */
export type SandboxPorts = { proxy: number; native: number };

/** 既定の候補: 範囲の中の、互いに違う整数を `SANDBOX_PORT_TRIES` 個。呼ぶたびに乱数で変わる。 */
export function sandboxPortCandidates(): number[] {
	const span = SANDBOX_PORT_MAX - SANDBOX_PORT_MIN + 1;
	const picked = new Set<number>();
	while (picked.size < SANDBOX_PORT_TRIES) picked.add(SANDBOX_PORT_MIN + Math.floor(Math.random() * span));
	return [...picked];
}

/**
 * 運転手の `run_spec` と同じ基準: PATH の `lsof -nP -iTCP:<port> -sTCP:LISTEN` が 0 で終われば使用中。
 * lsof が PATH に無いとき(status が null)は、運転手と同じく空きとみなす。
 */
export function isPortListening(port: number): boolean {
	return spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { stdio: 'ignore' }).status === 0;
}

/**
 * 候補を並びの順に確かめ(同じ候補は 1 回だけ)、使用中を飛ばして、最初の空きを proxy、次の空きを native にする。
 * 互いに違う空きが 2 つ無ければ、試したポートを全部書いた Error を throw する(使用中のポートは返さない)。
 */
export function pickSandboxPorts(candidates: readonly number[] = sandboxPortCandidates()): SandboxPorts {
	const tried = [...new Set(candidates)];
	const free: number[] = [];
	for (const port of tried) {
		if (!isPortListening(port)) free.push(port);
		if (free.length === 2) return { proxy: free[0]!, native: free[1]! };
	}
	throw new Error(
		`no two free ports for the gate sandbox: tried ${tried.join(', ') || '(none)'}; free ${free.join(', ') || '(none)'}`,
	);
}

/** 運転手を回した結果の失敗の文: 終了コードと stderr の全文(切らない)。 */
export function driverFailure(run: { status: number | null; stderr: string }): string {
	return `status ${run.status}; stderr:\n${run.stderr}`;
}
