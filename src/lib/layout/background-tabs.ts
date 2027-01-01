/**
 * 要件134: Background のセッションのタブ(契約1・8・9)。
 *
 * Rust の見張り(`src-tauri/src/background_tabs.rs`)が、フォーカスのある窓へ、マシンごとに「選んでいるペインが Background の
 * セッションに付いている」tmux のセッションの名前を知らせる。画面はそれを覚えてタブの中身(マシンと名前の組)と照合するだけで、
 * 読み取りは始めない。タブの中身にも控えにも書かない。読めなかったときは知らせが来ないので、前の見た目が残る。
 */
import type { TabContent } from './tab-content';
import type { TabId, Workspace } from './tabs';

/** Rust の BACKGROUND_TABS_EVENT(宛先はその窓だけ)。 */
export const BACKGROUND_TABS_EVENT = 'background_tabs';

/** 印の説明と読み上げの名前(契約2)。 */
export const BACKGROUND_SESSION_LABEL = 'Background session';

/** Rust の BackgroundTabs。host の null はこの Mac。 */
export interface BackgroundTabsPayload {
	host: string | null;
	sessions: string[];
}

/** マシン(null=この Mac)→ Background のセッションの名前。まだ知らされていないマシンは無い。 */
export type BackgroundSessions = ReadonlyMap<string | null, ReadonlySet<string>>;

export const NO_BACKGROUND_SESSIONS: BackgroundSessions = new Map();

function isPayload(payload: unknown): payload is BackgroundTabsPayload {
	if (typeof payload !== 'object' || payload === null) return false;
	const { host, sessions } = payload as Record<string, unknown>;
	return (host === null || typeof host === 'string') && Array.isArray(sessions) && sessions.every((name) => typeof name === 'string');
}

/** 知らせのマシンの分だけを置き換える。変わらない知らせと壊れた知らせ → 同じ参照。 */
export function withBackgroundSessions(known: BackgroundSessions, payload: unknown): BackgroundSessions {
	if (!isPayload(payload)) return known;
	const before = known.get(payload.host);
	const names = new Set(payload.sessions);
	if (before?.size === names.size && [...names].every((name) => before.has(name))) return known;
	return new Map(known).set(payload.host, names);
}

/** tmux のタブのマシン(null=この Mac)。ほかの種類は undefined。 */
function machineOf(content: TabContent): string | null | undefined {
	return content.kind === 'tmux' ? (content.host ?? null) : undefined;
}

function isBackgroundTab(content: TabContent, known: BackgroundSessions): boolean {
	if (content.kind === 'claude-attach') return true;
	return content.kind === 'tmux' && (known.get(content.host ?? null)?.has(content.session) ?? false);
}

/** 契約1: Background のタブ(知らせに名前のある tmux のタブと、claude-attach のタブ)。 */
export function backgroundTabIds(tabs: Workspace['tabs'], known: BackgroundSessions): Set<TabId> {
	return new Set(
		Object.values(tabs)
			.filter((tab) => isBackgroundTab(tab.content, known))
			.map((tab) => tab.id)
	);
}

/** tmux のタブが無くなったマシンの分を忘れる(開き直した直後は、次に読むまで染めない)。変わらなければ同じ参照。 */
export function keepMachinesOf(known: BackgroundSessions, tabs: Workspace['tabs']): BackgroundSessions {
	const machines = new Set(Object.values(tabs).map((tab) => machineOf(tab.content)));
	const kept = [...known].filter(([machine]) => machines.has(machine));
	return kept.length === known.size ? known : new Map(kept);
}
