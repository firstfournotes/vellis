/**
 * The Usage window (requirements.md #104, addendum a: A4, A6): the shape of Rust's `usage_report` answer
 * (src-tauri/src/agents/usage_report.rs, UsageReport as serde writes it), the choices of the window, and how its
 * numbers are written. Pure; no dependency.
 */

export type UsagePeriod = '24h' | '7d' | '30d' | '90d';
export type ProviderFilter = 'all' | 'claude' | 'codex';
/** This Mac and the hosts (`all`), this Mac (`local`), or one host of `agents.remoteHosts` (`ssh:<host>`). */
export type EnvironmentFilter = 'all' | 'local' | `ssh:${string}`;
/** `usage_report`'s `remote`: answer what is kept of the hosts, read the old ones again, or read them all again. */
export type RemoteMode = 'cached' | 'fetch' | 'refresh';
export type RemoteState = 'ok' | 'pending' | 'failed' | 'skipped';
export type Provider = 'claude' | 'codex';
/** What the window draws: the cost, the tokens, or the plan's limits (the bars and `/cost`'s text). */
export type UsageMode = 'cost' | 'tokens' | 'limits';

export interface UsageTotal {
	sessions: number;
	input: number;
	cache_write: number;
	cache_read: number;
	output: number;
	processed: number;
	cached_input: number;
	uncached_input: number;
	cost_usd: number;
	cache_savings_usd: number;
}
export interface ProviderTotal {
	provider: Provider;
	sessions: number;
	processed: number;
	cost_usd: number;
	/** Some of its models have no price (their cost is left out). */
	unpriced: boolean;
}
export interface SeriesPoint {
	start_ms: number;
	processed: number;
	cost_usd: number;
}
export interface ModelTotal {
	model: string;
	provider: Provider;
	processed: number;
	/** null: the model is not in the price table. */
	cost_usd: number | null;
}
/** One host of the setting in the answer (requirements.md #104, addendum a: A7). */
export interface RemoteStatus {
	host: string;
	state: RemoteState;
	/** Why a failed host gave no numbers (`Could not read <host>: …`). */
	message: string | null;
	fetched_at_ms: number | null;
}
export interface UsageReport {
	period: UsagePeriod;
	provider: ProviderFilter;
	environment: EnvironmentFilter;
	start_ms: number;
	end_ms: number;
	bucket: 'hour' | 'day';
	total: UsageTotal;
	providers: ProviderTotal[];
	series: SeriesPoint[];
	models: ModelTotal[];
	unpriced_models: boolean;
	prices_as_of: string;
	/** Rust always sends it; an answer of the older shape has none. */
	remotes?: RemoteStatus[];
}

export const USAGE_PERIODS: ReadonlyArray<{ value: UsagePeriod; label: string }> = [
	{ value: '24h', label: 'Past 24h' },
	{ value: '7d', label: '7 days' },
	{ value: '30d', label: '30 days' },
	{ value: '90d', label: '90 days' }
];
export const USAGE_PROVIDERS: ReadonlyArray<{ value: ProviderFilter; label: string }> = [
	{ value: 'all', label: 'All providers' },
	{ value: 'claude', label: 'Claude Code' },
	{ value: 'codex', label: 'Codex' }
];
/** The two that are always there; the hosts follow them ({@link environmentOptions}). */
export const USAGE_ENVIRONMENTS: ReadonlyArray<{ value: EnvironmentFilter; label: string }> = [
	{ value: 'all', label: 'All environments' },
	{ value: 'local', label: 'This Mac' }
];
export const USAGE_MODES: ReadonlyArray<{ value: UsageMode; label: string }> = [
	{ value: 'cost', label: 'Cost' },
	{ value: 'tokens', label: 'Tokens' },
	{ value: 'limits', label: 'Limits' }
];
export const UNPRICED_NOTE = 'Some models have no price; their cost is left out of the totals.';

const PROVIDER_NAMES: Record<Provider, string> = { claude: 'Claude Code', codex: 'Codex' };

export function providerName(provider: Provider): string {
	return PROVIDER_NAMES[provider] ?? provider;
}

const TOKEN_UNITS: ReadonlyArray<[number, string]> = [
	[1e3, 'K'],
	[1e6, 'M'],
	[1e9, 'B'],
	[1e12, 'T']
];

/** 999 -> `999`, 1234 -> `1.2K`, 1_500_000 -> `1.5M`, 10_300_000_000 -> `10.3B` (one decimal, no `.0`). */
export function formatTokens(n: number): string {
	if (!Number.isFinite(n)) return '—';
	if (Math.abs(n) < 1000) return String(Math.round(n));
	for (let i = 0; i < TOKEN_UNITS.length; i++) {
		const [size, unit] = TOKEN_UNITS[i]!;
		const value = Math.round((n / size) * 10) / 10;
		if (Math.abs(value) < 1000 || i === TOKEN_UNITS.length - 1) return `${value.toFixed(1).replace(/\.0$/, '')}${unit}`;
	}
	return String(n);
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** `$1,234.50`; `—` when the cost is not known. */
export function formatUsd(value: number | null | undefined): string {
	if (value === null || value === undefined || !Number.isFinite(value)) return '—';
	return usd.format(value);
}

/** Every cost is an estimate and says so (A4): `Estimated $1,234.50`; `—` when not known. */
export function formatEstimatedUsd(value: number | null | undefined): string {
	const text = formatUsd(value);
	return text === '—' ? text : `Estimated ${text}`;
}

/** The part's rounded share of the whole (`58%`); `—` when the part is not known or the whole is 0. */
export function shareText(part: number | null | undefined, whole: number): string {
	if (part === null || part === undefined || !Number.isFinite(part) || !Number.isFinite(whole) || whole === 0) return '—';
	return `${Math.round((part / whole) * 100)}%`;
}

/** `270 sessions`, `1 session`. */
export function sessionsText(n: number): string {
	return `${n} ${n === 1 ? 'session' : 'sessions'}`;
}

const REMOTE_STATES: ReadonlyArray<RemoteState> = ['ok', 'pending', 'failed', 'skipped'];

function isRemoteStatus(value: unknown): value is RemoteStatus {
	if (!value || typeof value !== 'object') return false;
	const s = value as Partial<RemoteStatus>;
	return typeof s.host === 'string' && s.host !== '' && REMOTE_STATES.includes(s.state as RemoteState);
}

/** Whether an answer has the shape of a report (anything else is ignored). `remotes` may be missing (an older answer). */
export function isUsageReport(value: unknown): value is UsageReport {
	if (!value || typeof value !== 'object') return false;
	const r = value as Partial<UsageReport>;
	if (r.remotes !== undefined && !(Array.isArray(r.remotes) && r.remotes.every(isRemoteStatus))) return false;
	return !!r.total && typeof r.total === 'object' && Array.isArray(r.providers) && Array.isArray(r.series) && Array.isArray(r.models);
}

/**
 * The environments to choose from: All environments, This Mac, then each host of the answer (`ssh:<host>`, once each).
 * A host chosen as `current` stays listed while an answer without it is drawn.
 */
export function environmentOptions(
	report: UsageReport | null,
	current?: EnvironmentFilter
): Array<{ value: EnvironmentFilter; label: string }> {
	const hosts = new Set((report?.remotes ?? []).map((remote) => remote.host));
	if (current?.startsWith('ssh:')) hosts.add(current.slice('ssh:'.length));
	return [...USAGE_ENVIRONMENTS, ...[...hosts].map((host) => ({ value: `ssh:${host}` as const, label: host }))];
}

/** One line under the total for a host that gave no numbers or is being read. */
export interface RemoteNote {
	host: string;
	state: 'failed' | 'pending';
	text: string;
}

/** The lines under the total, in the answer's order: a failed host's reason, a host being read; nothing for the others. */
export function remoteNotes(report: UsageReport | null): RemoteNote[] {
	const notes: RemoteNote[] = [];
	for (const remote of report?.remotes ?? []) {
		if (remote.state === 'failed') {
			notes.push({ host: remote.host, state: 'failed', text: remote.message || `Could not read ${remote.host}.` });
		} else if (remote.state === 'pending') {
			notes.push({ host: remote.host, state: 'pending', text: `Reading ${remote.host}…` });
		}
	}
	return notes;
}
