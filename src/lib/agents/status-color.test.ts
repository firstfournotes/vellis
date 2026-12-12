/**
 * Issue #986(Agents の窓の状態に色を付ける)の受け入れテスト — 状態から色のトークンを決める純関数(unit プロジェクト)。
 * 正本= Issue #986 の本文「振る舞い」1・2 と受け入れ基準「状態ごとの色の純関数: 9 つの状態それぞれが上の対応のトークンになる」。
 *
 * オーケストレーターの決定(2026-12-10): 純関数は **フロント** の `statusColorToken(status: RowStatus): string`
 * (`src/lib/agents/status-color.ts`)。返すのは CSS 変数の名前(`--` 付き。例 `'--color-warning-text'`)。
 * `RowStatus` は `src/lib/agents/snapshot.ts` の `{ kind: string; detail?: unknown }`(Rust の `RowStatus` を serde
 * `tag="kind", content="detail", rename_all="snake_case"` で出したもの)。Agents の窓と、後で要件102 のパネルが同じ関数を使う。
 *
 * 判定するもの:
 * - 9 つの状態の対応: needs_permission / needs_answer / sign_in_required / needs_you → `--color-warning-text`、
 *   working → `--color-success-text`、done → `--color-accent-text`、error → `--color-danger-text`、
 *   idle / unknown → `--color-text-secondary`。detail の有無・中身(serde の形: 無い / null / 文字 / 数)で変わらない
 * - 知らない kind(将来の状態・空)も `--color-text-secondary`
 * - 純関数: 引数を書き換えない・同じ引数に同じ答え
 * - 返すトークンは theme.css(生成物)のライトの `:root` に定義がある(新しい 3 つは Issue #986 で足す)
 * - 1 か所: Agents の窓(`AgentsWindowView.svelte`)がこの関数を使う。関数のファイルに色のリテラルを書かない(AC-56-3 の考え方)
 *
 * 赤の源(実装の前): `./status-color` が無いので import で赤(ファイルごと)。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { statusColorToken } from './status-color';
import type { RowStatus } from './snapshot';

const REPO_ROOT = resolve(__dirname, '../../..');
const THEME_CSS = resolve(REPO_ROOT, 'src/styles/theme.css');
const STATUS_COLOR_FILE = resolve(REPO_ROOT, 'src/lib/agents/status-color.ts');
const VIEW_FILE = resolve(REPO_ROOT, 'src/components/agents/AgentsWindowView.svelte');

const WARNING = '--color-warning-text';
const SUCCESS = '--color-success-text';
const ACCENT = '--color-accent-text';
const DANGER = '--color-danger-text';
const SECONDARY = '--color-text-secondary';

/** The 9 states (Rust's `RowStatus`, as serde writes them), each with the detail shapes it can carry, and the token. */
const CASES: [string, RowStatus[], string][] = [
	['needs_permission', [{ kind: 'needs_permission' }], WARNING],
	['needs_answer', [{ kind: 'needs_answer' }], WARNING],
	['sign_in_required', [{ kind: 'sign_in_required' }], WARNING],
	['needs_you', [{ kind: 'needs_you', detail: null }, { kind: 'needs_you', detail: 'sandbox request' }, { kind: 'needs_you' }], WARNING],
	['working', [{ kind: 'working', detail: null }, { kind: 'working', detail: 40 }, { kind: 'working', detail: 0 }, { kind: 'working' }], SUCCESS],
	['done', [{ kind: 'done' }], ACCENT],
	['error', [{ kind: 'error', detail: null }, { kind: 'error', detail: 'build failed' }, { kind: 'error' }], DANGER],
	['idle', [{ kind: 'idle' }], SECONDARY],
	['unknown', [{ kind: 'unknown', detail: null }, { kind: 'unknown', detail: 'zzz' }, { kind: 'unknown' }], SECONDARY],
];

describe('Issue #986: statusColorToken — the colour token of each state (one pure function)', () => {
	it('covers the 9 states of Rust’s RowStatus', () => {
		expect(CASES.map(([k]) => k)).toEqual([
			'needs_permission',
			'needs_answer',
			'sign_in_required',
			'needs_you',
			'working',
			'done',
			'error',
			'idle',
			'unknown',
		]);
	});

	for (const [kind, statuses, token] of CASES) {
		it(`${kind} → ${token} (whatever its detail)`, () => {
			for (const s of statuses) expect(statusColorToken(s), JSON.stringify(s)).toBe(token);
		});
	}

	it('the 4 waiting states share the warning token; working, done, error each have their own; idle and unknown stay secondary', () => {
		const of = (kind: string) => statusColorToken({ kind });
		expect(new Set(['needs_permission', 'needs_answer', 'sign_in_required', 'needs_you'].map(of))).toEqual(new Set([WARNING]));
		expect(new Set([of('working'), of('done'), of('error'), of('needs_permission'), of('idle')]).size).toBe(5);
		expect(of('idle')).toBe(of('unknown'));
	});

	it('a kind it does not know (a future state, an empty kind, another spelling) → --color-text-secondary', () => {
		for (const kind of ['zzz', '', 'blocked', 'waiting', 'NeedsPermission', 'Working', 'needs-permission']) {
			expect(statusColorToken({ kind }), JSON.stringify(kind)).toBe(SECONDARY);
			expect(statusColorToken({ kind, detail: 'x' }), JSON.stringify(kind)).toBe(SECONDARY);
		}
	});

	it('returns a CSS custom property name (with the leading --), not a var() or a colour', () => {
		for (const [, statuses] of CASES) {
			for (const s of statuses) expect(statusColorToken(s)).toMatch(/^--color-[a-z-]+$/);
		}
	});

	it('is pure: the argument is not changed, and the same argument gives the same answer', () => {
		for (const [, statuses] of CASES) {
			for (const s of statuses) {
				const before = JSON.stringify(s);
				const a = statusColorToken(s);
				const b = statusColorToken(s);
				expect(a).toBe(b);
				expect(JSON.stringify(s)).toBe(before);
			}
		}
		const frozen = Object.freeze({ kind: 'working', detail: Object.freeze({ n: 40 }) }) as RowStatus;
		expect(statusColorToken(frozen)).toBe(SUCCESS);
	});

	it('every token it returns is defined in theme.css’s light :root (the 3 new ones are added by Issue #986)', () => {
		const css = readFileSync(THEME_CSS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
		const root = /(^|\})\s*:root\s*\{([^}]*)\}/.exec(css);
		expect(root, 'theme.css has a :root block').not.toBeNull();
		const defined = new Set(Array.from(root![2]!.matchAll(/(--[\w-]+)\s*:/g), (m) => m[1]!));
		const used = new Set<string>(CASES.flatMap(([, statuses]) => statuses.map((s): string => statusColorToken(s))));
		expect([...used].filter((t) => !defined.has(t)), 'tokens returned but not defined in theme.css :root').toEqual([]);
	});
});

describe('Issue #986: one place, and no colour literal', () => {
	it('status-color.ts writes no colour literal (#hex, a colour function or a named colour as a value)', () => {
		const src = readFileSync(STATUS_COLOR_FILE, 'utf8')
			.replace(/\/\*[\s\S]*?\*\//g, ' ')
			.replace(/\/\/[^\n]*/g, ' ');
		expect(src.match(/#[0-9a-fA-F]{3,8}\b/g), '#hex in status-color.ts').toBeNull();
		expect(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(/i.test(src), 'a colour function in status-color.ts').toBe(false);
	});

	it('the Agents window (AgentsWindowView.svelte) uses statusColorToken from $lib/agents/status-color', () => {
		const src = readFileSync(VIEW_FILE, 'utf8');
		expect(src).toMatch(/import\s*\{[^}]*\bstatusColorToken\b[^}]*\}\s*from\s*['"](\$lib\/agents\/status-color|\.\.\/\.\.\/lib\/agents\/status-color)(\.ts)?['"]/);
		const markupAndScript = src.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
		expect((markupAndScript.match(/\bstatusColorToken\s*\(/g) ?? []).length, 'statusColorToken( is called in the view').toBeGreaterThan(0);
	});

	it('the Agents window’s markup writes no colour literal (#hex or a colour function) — the colour comes from the token', () => {
		const src = readFileSync(VIEW_FILE, 'utf8');
		const markup = src
			.replace(/<script[^>]*>[\s\S]*?<\/script>/g, '')
			.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '')
			.replace(/<!--[\s\S]*?-->/g, '');
		expect(markup.match(/#[0-9a-fA-F]{3,8}\b/g), 'markup #hex').toBeNull();
		expect(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|light-dark)\s*\(/i.test(markup), 'markup colour function').toBe(false);
	});
});
