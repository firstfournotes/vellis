/**
 * The colours of the terminal alone (Issue #970): View ▸ Appearance ▸ Terminal ▸
 * Same as App / Light / Dark, kept as `appearance.terminalTheme` in settings.json
 * and handed over as the `terminal` of the resolved theme (`get_theme`,
 * `theme_changed`).
 *
 * Same as App leaves the terminal on the app's tokens. Light / Dark put the
 * theme's light / dark values of the 21 existing `--color-terminal-*` tokens
 * (requirement #76 契約10) on the terminal's own root, so only xterm and the
 * ground around it change; no new token is made.
 */
import defaultTheme from '../../themes/default.json';
import { TERMINAL_TOKEN_NAMES } from './terminal';
import type { ResolvedTheme } from './theme';

/** The values of `appearance.terminalTheme`, in the menu's order. Same as `settings::TERMINAL_THEMES`. */
export const TERMINAL_THEMES = ['app', 'light', 'dark'] as const;

export type TerminalThemeMode = (typeof TERMINAL_THEMES)[number];

/** The terminal's mode of a resolved theme: `'app'` when it is missing or not one of the three. */
export function terminalThemeMode(theme: { terminal?: unknown } | null | undefined): TerminalThemeMode {
	const mode = theme?.terminal;
	return TERMINAL_THEMES.find((known) => known === mode) ?? 'app';
}

/**
 * The custom properties to put on the terminal's root for `mode`: none for
 * `'app'` (and anything unknown), else the 21 `--color-terminal-*` values of
 * the theme's light / dark side (`themes/default.json` without a theme).
 * Independent of the app's mode.
 */
export function terminalColorOverrides(
	mode: string,
	theme: ResolvedTheme | null | undefined
): Record<string, string> {
	if (mode !== 'light' && mode !== 'dark') return {};
	const values: Record<string, string> = (theme ?? defaultTheme)[mode];
	const overrides: Record<string, string> = {};
	for (const name of TERMINAL_TOKEN_NAMES) {
		const value = values[name.slice(2)];
		if (value !== undefined) overrides[name] = value;
	}
	return overrides;
}
