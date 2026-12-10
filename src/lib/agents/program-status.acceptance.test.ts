/**
 * 要件94 段階1(Agents の窓)の受け入れテスト — OSC 7501(Program Status Protocol rev 0.4)の受け口(AC-94-3a・契約3・12。unit プロジェクト)。
 * docs/requirements/req-94.md 契約3・12。公開の形は docs/requirements/req-94-interfaces.md §4.1(implementer はこれに従う)。
 *
 * 判定するもの:
 * - 問い合わせ `?` に決まった答えを返す。実物の xterm.js(jsdom・open しない)に付けて、答えが DA1 の答えより **先に** PTY へ出ることを見る
 * - 周回0 の実機の記録(__fixtures__/osc7501-reports.json)が全部そのとおりに読める(base64 の msg / title・id・kind・clear)
 * - 仕様の限界と捨て方: 上限超(body・key・msg・title・app・id)は丸ごと捨てる、形の悪い pair は飛ばす、知らない key は無視、同じ key は最後、
 *   base64 が解けない / 制御文字入りの msg は捨てる
 * - 1 ターミナルの記録の表: 報告は丸ごと置き換え、clear は id 以下(id 無しは全部)、同じ中身の繰り返しは時刻を進めない、256 件で古いものから捨てる、
 *   シェルのプロセスが終わったら working / blocked を消して done / error / idle は残す
 *
 * ## 赤の源
 * `./program-status` が無いので import で赤。
 *
 * ## 判断の記録(test-writer 2026-12-04)
 * - body の上限は 4087 bytes(= 4096 − "ESC ] 7501 ;" 7 − "ESC \" 2)に 1 つに決める(handler は ST を見ないので BEL / ESC \ で分けない)
 * - key の長さ超(16 bytes)は丸ごと捨てる(仕様の Limits の表に載る)。形の悪い pair(`=` 無し・空の key・key が [a-z]+ でない)は飛ばす
 * - progress は working / blocked のときだけ(ほかの state では null)。0〜100 の整数以外は null
 * - 同じ中身の繰り返し(周回0 で `working` が 2 回続いた)は changed_at_ms を進めず false を返す
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { Terminal } from '@xterm/xterm';

import {
	PROGRAM_STATUS_LIMITS,
	PROGRAM_STATUS_OSC,
	PROGRAM_STATUS_QUERY_REPLY,
	ProgramStatusRecords,
	attachProgramStatus,
	parseProgramStatus,
	type ProgramStatusReport,
} from './program-status';

interface FixtureCase {
	body: string;
	expected: { kind: 'query' } | ProgramStatusReport;
}
interface Fixture {
	run1: FixtureCase[];
	run2: FixtureCase[];
	sequence_run1: string[];
	sequence_run2_killed: string[];
}

const fixture: Fixture = JSON.parse(
	readFileSync(fileURLToPath(new URL('./__fixtures__/osc7501-reports.json', import.meta.url)), 'utf8')
);

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

function report(overrides: Partial<ProgramStatusReport> & Pick<ProgramStatusReport, 'state'>): ProgramStatusReport {
	return { id: null, kind: null, progress: null, app: null, title: null, msg: null, ...overrides };
}

function reportOf(body: string): ProgramStatusReport {
	const parsed = parseProgramStatus(body);
	expect(parsed, body).not.toBeNull();
	expect(parsed!.kind, body).toBe('report');
	return (parsed as { kind: 'report'; report: ProgramStatusReport }).report;
}

// ---------------------------------------------------------------------------
// 問い合わせと答え
// ---------------------------------------------------------------------------

describe('AC-94-3a: the query `?` gets the fixed reply', () => {
	it('constants: OSC 7501, the reply names the states and kinds, nothing from any report', () => {
		expect(PROGRAM_STATUS_OSC).toBe(7501);
		expect(PROGRAM_STATUS_QUERY_REPLY).toBe(
			'\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\'
		);
		expect(PROGRAM_STATUS_LIMITS).toEqual({
			body: 4087,
			key: 16,
			msgEncoded: 2732,
			msgDecoded: 2048,
			titleEncoded: 256,
			titleDecoded: 192,
			app: 32,
			id: 128,
			idSegment: 32,
			idDepth: 8,
			records: 256,
		});
	});

	it('`?` (with or without blanks) parses as a query', () => {
		expect(parseProgramStatus('?')).toEqual({ kind: 'query' });
		expect(parseProgramStatus(' ? ')).toEqual({ kind: 'query' });
	});

	it('on a real xterm.js: the reply is sent before the DA1 answer (Claude Code sends `?` then `ESC [ c` back to back)', async () => {
		const term = new Terminal({ allowProposedApi: true });
		const log: string[] = [];
		term.onData((d) => log.push(`pty:${d}`));
		const reports: ProgramStatusReport[] = [];
		const handle = attachProgramStatus(term, {
			send: (bytes) => log.push(`send:${new TextDecoder().decode(bytes)}`),
			onReport: (r) => reports.push(r),
		});
		term.write('\x1b]7501;?\x07\x1b[c');
		await vi.waitFor(() => expect(log.length).toBeGreaterThanOrEqual(2));
		expect(log[0]).toBe(`send:${PROGRAM_STATUS_QUERY_REPLY}`);
		expect(log[1]).toMatch(/^pty:\x1b\[\?.*c$/);
		expect(reports).toEqual([]);

		term.write('\x1b]7501;state=blocked:app=claude-code:kind=permission:msg=dHJ1c3QgdGhpcyBmb2xkZXI=\x1b\\');
		await vi.waitFor(() => expect(reports).toHaveLength(1));
		expect(reports[0]).toEqual(report({ state: 'blocked', app: 'claude-code', kind: 'permission', msg: 'trust this folder' }));
		expect(log).toHaveLength(2);

		term.write('\x1b]7501;state=done:app=claude-code\x07');
		await vi.waitFor(() => expect(reports).toHaveLength(2));
		expect(reports[1].state).toBe('done');

		term.write('\x1b]7501;this is not a report\x07');
		await new Promise((r) => setTimeout(r, 30));
		expect(reports).toHaveLength(2);

		handle.dispose();
		term.write('\x1b]7501;state=working:app=claude-code\x07\x1b]7501;?\x07');
		await new Promise((r) => setTimeout(r, 30));
		expect(reports).toHaveLength(2);
		expect(log.filter((l) => l.startsWith('send:'))).toHaveLength(1);
		term.dispose();
	});
});

// ---------------------------------------------------------------------------
// 実機の記録
// ---------------------------------------------------------------------------

describe('AC-94-3a: every report recorded in 周回0 parses as recorded', () => {
	for (const [run, cases] of [
		['run1', fixture.run1],
		['run2', fixture.run2],
	] as const) {
		for (const c of cases) {
			it(`${run}: ${c.body.slice(0, 60)}`, () => {
				const expected = 'kind' in c.expected && c.expected.kind === 'query' && !('state' in c.expected)
					? { kind: 'query' }
					: { kind: 'report', report: c.expected };
				expect(parseProgramStatus(c.body)).toEqual(expected);
			});
		}
	}
});

// ---------------------------------------------------------------------------
// 文法・限界
// ---------------------------------------------------------------------------

describe('AC-94-3a: grammar and limits of rev 0.4', () => {
	it('no state, unknown state or an empty body is discarded', () => {
		expect(parseProgramStatus('')).toBeNull();
		expect(parseProgramStatus('app=claude-code')).toBeNull();
		expect(parseProgramStatus('state=sleeping:app=claude-code')).toBeNull();
		expect(parseProgramStatus('state=')).toBeNull();
	});

	it('malformed pairs are skipped, unknown keys ignored, the last value of a key wins', () => {
		expect(reportOf('state=working:nonsense:app=claude-code')).toEqual(report({ state: 'working', app: 'claude-code' }));
		expect(reportOf('state=working:=x:app=claude-code')).toEqual(report({ state: 'working', app: 'claude-code' }));
		expect(reportOf('state=working:Key=x:k3y=y:app=claude-code')).toEqual(report({ state: 'working', app: 'claude-code' }));
		expect(reportOf('state=working:future=1:app=claude-code')).toEqual(report({ state: 'working', app: 'claude-code' }));
		expect(reportOf('state=working:state=done')).toEqual(report({ state: 'done' }));
		expect(reportOf('state=working:app=a:app=b')).toEqual(report({ state: 'working', app: 'b' }));
	});

	it('body: 4087 bytes accepted, 4088 discarded whole', () => {
		const prefix = 'state=working:zzzz=';
		const ok = prefix + 'a'.repeat(PROGRAM_STATUS_LIMITS.body - prefix.length);
		expect(ok.length).toBe(4087);
		expect(reportOf(ok)).toEqual(report({ state: 'working' }));
		expect(parseProgramStatus(ok + 'a')).toBeNull();
	});

	it('key: 16 bytes accepted (unknown key, ignored), 17 bytes discards the whole report', () => {
		expect(reportOf('state=working:abcdefghijklmnop=1')).toEqual(report({ state: 'working' }));
		expect(parseProgramStatus('state=working:abcdefghijklmnopq=1')).toBeNull();
	});

	it('progress: 0–100 integer, only while working / blocked', () => {
		expect(reportOf('state=working:progress=40').progress).toBe(40);
		expect(reportOf('state=working:progress=0').progress).toBe(0);
		expect(reportOf('state=blocked:kind=question:progress=100').progress).toBe(100);
		expect(reportOf('state=working:progress=101').progress).toBeNull();
		expect(reportOf('state=working:progress=-1').progress).toBeNull();
		expect(reportOf('state=working:progress=abc').progress).toBeNull();
		expect(reportOf('state=working:progress=4.5').progress).toBeNull();
		expect(reportOf('state=done:progress=40').progress).toBeNull();
	});

	it('kind: permission / question / auth while blocked; anything else is null', () => {
		expect(reportOf('state=blocked:kind=permission').kind).toBe('permission');
		expect(reportOf('state=blocked:kind=question').kind).toBe('question');
		expect(reportOf('state=blocked:kind=auth').kind).toBe('auth');
		expect(reportOf('state=blocked:kind=coffee')).toEqual(report({ state: 'blocked' }));
		expect(reportOf('state=working:kind=permission').kind).toBeNull();
	});

	it('app: [A-Za-z0-9_.+-] up to 32, otherwise null', () => {
		expect(reportOf('state=idle:app=claude-code').app).toBe('claude-code');
		expect(reportOf('state=idle:app=my_tool.v2+beta').app).toBe('my_tool.v2+beta');
		expect(reportOf(`state=idle:app=${'a'.repeat(32)}`).app).toBe('a'.repeat(32));
		expect(reportOf(`state=idle:app=${'a'.repeat(33)}`).app).toBeNull();
		expect(reportOf('state=idle:app=claude code').app).toBeNull();
		expect(reportOf('state=idle:app=claude/code').app).toBeNull();
	});

	it('id: segments of up to 32 chars, up to 8 levels, 128 chars in all; a bad id discards the report', () => {
		expect(reportOf('state=working:id=a9aeeda4f2c9349db').id).toBe('a9aeeda4f2c9349db');
		expect(reportOf('state=working:id=us-east/db_1/step.2').id).toBe('us-east/db_1/step.2');
		expect(reportOf(`state=working:id=${'s'.repeat(32)}`).id).toBe('s'.repeat(32));
		expect(parseProgramStatus(`state=working:id=${'s'.repeat(33)}`)).toBeNull();
		expect(reportOf(`state=working:id=${Array(8).fill('x').join('/')}`).id).toBe(Array(8).fill('x').join('/'));
		expect(parseProgramStatus(`state=working:id=${Array(9).fill('x').join('/')}`)).toBeNull();
		expect(parseProgramStatus(`state=working:id=${Array(5).fill('s'.repeat(30)).join('/')}`)).toBeNull();
		expect(parseProgramStatus('state=working:id=a b')).toBeNull();
		expect(parseProgramStatus('state=working:id=héllo')).toBeNull();
		expect(parseProgramStatus('state=working:id=')).toBeNull();
		expect(reportOf('state=clear:id=us-east')).toEqual(report({ state: 'clear', id: 'us-east' }));
	});

	it('msg / title: base64 UTF-8; bad base64, control characters, or over the limits discard the report', () => {
		expect(reportOf(`state=working:msg=${b64('Pushing image')}`).msg).toBe('Pushing image');
		expect(reportOf(`state=working:title=${b64('US East')}`).title).toBe('US East');
		expect(reportOf(`state=done:msg=${b64('touch probe-perm.txt 実行完了、空ファイル作成')}`).msg).toBe(
			'touch probe-perm.txt 実行完了、空ファイル作成'
		);
		expect(parseProgramStatus('state=working:msg=!!!not-base64!!!')).toBeNull();
		expect(parseProgramStatus(`state=working:msg=${b64('a\x07b')}`)).toBeNull();
		expect(parseProgramStatus(`state=working:msg=${b64('a\x1b[31mb')}`)).toBeNull();
		expect(parseProgramStatus(`state=working:msg=${b64('a\x7fb')}`)).toBeNull();
		expect(parseProgramStatus(`state=working:msg=${b64('a\u0085b')}`)).toBeNull();
		expect(parseProgramStatus(`state=working:title=${b64('a\nb')}`)).toBeNull();
		expect(reportOf(`state=working:msg=${b64('a'.repeat(2048))}`).msg).toHaveLength(2048);
		expect(parseProgramStatus(`state=working:msg=${b64('a'.repeat(2049))}`)).toBeNull();
		expect(parseProgramStatus(`state=working:msg=${b64('a'.repeat(2052))}`)).toBeNull();
		expect(reportOf(`state=working:title=${b64('t'.repeat(192))}`).title).toHaveLength(192);
		expect(parseProgramStatus(`state=working:title=${b64('t'.repeat(193))}`)).toBeNull();
		expect(parseProgramStatus(`state=working:msg=${b64('\xff\xfe')}`)).not.toBeNull();
	});

	it('the spec examples parse as written', () => {
		expect(reportOf('state=working:id=us-east:title=VVMgRWFzdA==:progress=40:msg=UHVzaGluZyBpbWFnZQ==')).toEqual(
			report({ state: 'working', id: 'us-east', title: 'US East', progress: 40, msg: 'Pushing image' })
		);
		expect(reportOf('state=blocked:kind=permission:id=eu-west:title=RVUgV2VzdA==')).toEqual(
			report({ state: 'blocked', kind: 'permission', id: 'eu-west', title: 'EU West' })
		);
	});
});

// ---------------------------------------------------------------------------
// 記録の表
// ---------------------------------------------------------------------------

function play(records: ProgramStatusRecords, bodies: string[]) {
	for (const body of bodies) {
		const parsed = parseProgramStatus(body);
		if (parsed && parsed.kind === 'report') records.apply(parsed.report);
	}
}

describe('AC-94-3a: the per-terminal table of records', () => {
	it('run1 replayed: trust prompt → clear → idle → working → done → child a9ae… → clear child → done → clear all → empty', () => {
		let now = 1000;
		const records = new ProgramStatusRecords(() => now);
		const seq = fixture.sequence_run1;
		const step = (n: number) => {
			now += 1000;
			const parsed = parseProgramStatus(seq[n]);
			expect(parsed?.kind).toBe('report');
			return records.apply((parsed as { kind: 'report'; report: ProgramStatusReport }).report);
		};
		expect(step(0)).toBe(true); // blocked permission (trust this folder)
		expect(records.snapshot()).toEqual([
			{ id: null, state: 'blocked', kind: 'permission', progress: null, app: 'claude-code', title: null, msg: 'trust this folder', changed_at_ms: 2000 },
		]);
		expect(step(1)).toBe(true); // clear
		expect(records.size).toBe(0);
		expect(step(1)).toBe(false); // clear on empty changes nothing
		for (let i = 2; i <= 13; i++) step(i);
		expect(records.size).toBe(1);
		expect(step(14)).toBe(true); // child a9aeeda4f2c9349db working, title "Reply with ok"
		expect(records.size).toBe(2);
		const snap = records.snapshot();
		expect(snap[0].id).toBeNull();
		expect(snap[0].state).toBe('working');
		expect(snap[1]).toMatchObject({ id: 'a9aeeda4f2c9349db', state: 'working', title: 'Reply with ok' });
		step(15); // root working again (no msg)
		expect(step(16)).toBe(true); // clear child
		expect(records.size).toBe(1);
		expect(records.snapshot()[0].id).toBeNull();
		step(17);
		step(18);
		expect(records.snapshot()[0]).toMatchObject({ state: 'done', msg: 'subagent launched; replied "ok" as requested' });
		expect(step(19)).toBe(true); // clear all
		expect(records.size).toBe(0);
		expect(step(20)).toBe(false);
	});

	it('a report replaces the record whole; the same content again does not move changed_at_ms and returns false', () => {
		let now = 100;
		const records = new ProgramStatusRecords(() => now);
		expect(records.apply(report({ state: 'working', app: 'claude-code', msg: 'Creating file' }))).toBe(true);
		now = 200;
		expect(records.apply(report({ state: 'working', app: 'claude-code', msg: 'Creating file' }))).toBe(false);
		expect(records.snapshot()[0].changed_at_ms).toBe(100);
		now = 300;
		expect(records.apply(report({ state: 'working', app: 'claude-code' }))).toBe(true);
		expect(records.snapshot()[0]).toEqual({
			id: null, state: 'working', kind: null, progress: null, app: 'claude-code', title: null, msg: null, changed_at_ms: 300,
		});
	});

	it('clear with an id removes that record and everything under it; clear without an id removes all', () => {
		const records = new ProgramStatusRecords(() => 1);
		records.apply(report({ state: 'working' }));
		records.apply(report({ state: 'working', id: 'us-east' }));
		records.apply(report({ state: 'working', id: 'us-east/db' }));
		records.apply(report({ state: 'blocked', kind: 'permission', id: 'eu-west' }));
		expect(records.size).toBe(4);
		expect(records.apply(report({ state: 'clear', id: 'us-east' }))).toBe(true);
		expect(records.snapshot().map((r) => r.id)).toEqual([null, 'eu-west']);
		expect(records.apply(report({ state: 'clear', id: 'nobody' }))).toBe(false);
		expect(records.apply(report({ state: 'clear' }))).toBe(true);
		expect(records.size).toBe(0);
	});

	it('at most 256 records: the oldest (by changed_at_ms) goes first', () => {
		let now = 0;
		const records = new ProgramStatusRecords(() => ++now);
		for (let i = 0; i < 256; i++) records.apply(report({ state: 'working', id: `c${i}` }));
		expect(records.size).toBe(256);
		records.apply(report({ state: 'working', id: 'c5' })); // refreshes c5? same content → no change in time
		records.apply(report({ state: 'working', id: 'c256' }));
		expect(records.size).toBe(256);
		const ids = records.snapshot().map((r) => r.id);
		expect(ids).not.toContain('c0');
		expect(ids).toContain('c256');
		expect(ids).toContain('c5');
	});

	it('run2 (killed with -9 while blocked): the table keeps the blocked root until the shell returns; then it is pruned', () => {
		const records = new ProgramStatusRecords(() => 1);
		play(records, fixture.sequence_run2_killed);
		expect(records.snapshot()).toEqual([
			{ id: null, state: 'blocked', kind: 'permission', progress: null, app: 'claude-code', title: null, msg: 'approve Bash: rm probe-perm.txt', changed_at_ms: 1 },
		]);
		expect(records.onProcessExit()).toBe(true);
		expect(records.size).toBe(0);
		expect(records.onProcessExit()).toBe(false);
	});

	it('onProcessExit drops working / blocked (root and children) and keeps done / error / idle', () => {
		const records = new ProgramStatusRecords(() => 1);
		records.apply(report({ state: 'done', msg: 'finished' }));
		records.apply(report({ state: 'working', id: 'a' }));
		records.apply(report({ state: 'blocked', kind: 'question', id: 'b' }));
		records.apply(report({ state: 'error', id: 'c', msg: 'rsync failed' }));
		records.apply(report({ state: 'idle', id: 'd' }));
		expect(records.onProcessExit()).toBe(true);
		expect(records.snapshot().map((r) => [r.id, r.state])).toEqual([
			[null, 'done'],
			['c', 'error'],
			['d', 'idle'],
		]);
		expect(records.onProcessExit()).toBe(false);
	});

	it('snapshot lists the root first, then children in the order they were first seen', () => {
		const records = new ProgramStatusRecords(() => 1);
		records.apply(report({ state: 'working', id: 'b' }));
		records.apply(report({ state: 'working', id: 'a' }));
		records.apply(report({ state: 'working' }));
		records.apply(report({ state: 'done', id: 'b' }));
		expect(records.snapshot().map((r) => r.id)).toEqual([null, 'b', 'a']);
	});
});
