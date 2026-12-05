/**
 * THE FIRST-PAINT THEME: what app/layout.tsx puts on <html> before any
 * client code runs — the record's appearance, the active theme (Claude Dark
 * or Claude Light) and its color variables with every override applied.
 * The layout calls connection() first, so this never bakes into a prerender.
 */

import { effectiveColors, resolveTheme, themeVars, type AppearanceSettings, type Theme } from "../core";
import { readSettings } from "../store/settings.ts";

/** Everything the layout needs for a flash-free first paint. */
export interface ThemeBoot {
	appearance: AppearanceSettings | undefined;
	theme: Theme;
	/** The CSS variables for <html style>. */
	vars: Record<string, string>;
}

/** Read the record; resolve the active theme and its vars. */
export function readThemeBoot(): ThemeBoot {
	const appearance = readSettings()?.appearance;
	const theme = resolveTheme(appearance?.theme);
	return { appearance, theme, vars: themeVars(effectiveColors(theme, appearance), theme.mode) };
}
