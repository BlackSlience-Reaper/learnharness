/**
 * THEMES: the color vocabulary and its translation into the shadcn tokens
 * the components consume. Pure and browser-safe: the layout (first paint),
 * the provider and the Settings section share it.
 *
 * A theme is 12 hex colors plus the variant it renders as (dark/light).
 * Two built-ins (Claude Dark, Claude Light; Claude UI wave, 2026-12-05).
 * The settings record names the active theme by id and carries per-color
 * OVERRIDES that survive every theme switch.
 */

import type { AppearanceSettings } from "./settings.ts";

/** The variant on screen: the `dark`/`light` class on <html>. */
export type ThemeMode = "dark" | "light";
/** Kept for the mode-aware renderers (graph canvas, mermaid). */
export type RenderedMode = ThemeMode;

/** The 12 theme colors, in the order the Settings grid shows them. */
export const THEME_COLOR_KEYS = [
	"background",
	"accent",
	"surface",
	"bold",
	"border",
	"italic",
	"text",
	"code",
	"textMuted",
	"error",
	"success",
	"warning",
] as const;

/** One of the twelve theme colors. */
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];
/** A full palette: every key, each a #hex. */
export type ThemeColors = Record<ThemeColorKey, string>;

/** The keys whose override lives in `appearance.colors` — the other three
 *  keep their pre-theme homes (`background`, `mdRendering.boldColor` and
 *  `mdRendering.italicColor`). */
export const COLOR_OVERRIDE_KEYS = [
	"surface",
	"border",
	"text",
	"textMuted",
	"accent",
	"code",
	"error",
	"success",
	"warning",
] as const;

/** A key whose override lives in `appearance.colors`. */
export type ColorOverrideKey = (typeof COLOR_OVERRIDE_KEYS)[number];
/** `appearance.colors`: hex wins over the theme; null/absent = the theme's color. */
export type AppearanceColorOverrides = Partial<Record<ColorOverrideKey, string | null>>;

/** A theme: its name, the variant it renders as, and its 12 colors. */
export interface Theme {
	id: string;
	name: string;
	mode: ThemeMode;
	colors: ThemeColors;
}

/** #rgb / #rrggbb (case-insensitive). Mirrors settings.isHexColor without
 *  importing it (settings.ts imports this module's types). */
function isHex(value: unknown): value is string {
	return typeof value === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value);
}

/** Valid stored theme ids: a lowercase slug. Unknown slugs still resolve
 *  (resolveTheme), so a record written by an older version stays readable. */
export function isThemeId(value: unknown): value is string {
	return typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 64;
}

/** The two themes (Claude UI wave, 2026-12-05), taken from the Claude
 *  desktop app: a warm charcoal and a cream page, one clay accent. Bold
 *  is the strongest ink, italic the body ink, inline code a clay tone. */
export const BUILTIN_THEMES: readonly Theme[] = [
	{
		id: "claude-dark",
		name: "Claude Dark",
		mode: "dark",
		colors: {
			background: "#262624", surface: "#30302e", border: "#3e3d39", text: "#faf9f5", textMuted: "#a6a39a",
			accent: "#d97757", bold: "#ffffff", italic: "#faf9f5", code: "#e0876a",
			error: "#e07a6f", success: "#6fbf86", warning: "#e2b04a",
		},
	},
	{
		id: "claude-light",
		name: "Claude Light",
		mode: "light",
		colors: {
			background: "#faf9f5", surface: "#f0eee6", border: "#e0ddd2", text: "#3d3d3a", textMuted: "#83827d",
			accent: "#d97757", bold: "#141413", italic: "#3d3d3a", code: "#c4613f",
			error: "#c64545", success: "#3f8f6b", warning: "#b8822a",
		},
	},
];

/** The theme a record without `appearance.theme` renders. */
export const DEFAULT_THEME_ID = "claude-dark";
/** Claude Dark: the default, and the fallback for an unknown dark id. */
export const DEFAULT_THEME: Theme = BUILTIN_THEMES[0]!;
const CLAUDE_LIGHT: Theme = BUILTIN_THEMES[1]!;

/** Light presets of earlier versions: a record still naming one renders
 *  Claude Light; every other retired or unknown id renders Claude Dark. */
const RETIRED_LIGHT_IDS: ReadonlySet<string> = new Set(["catppuccin-latte", "rose-pine-dawn", "ivory", "pastel"]);

/** A built-in id (the only ids a write may select). */
export function isBuiltinThemeId(id: string): boolean {
	return BUILTIN_THEMES.some((t) => t.id === id);
}

/** The active theme for a stored id (see RETIRED_LIGHT_IDS). */
export function resolveTheme(id: string | null | undefined): Theme {
	if (!id) return DEFAULT_THEME;
	return BUILTIN_THEMES.find((t) => t.id === id) ?? (RETIRED_LIGHT_IDS.has(id) ? CLAUDE_LIGHT : DEFAULT_THEME);
}

/** The single place the two override homes merge onto the theme: the
 *  legacy keys (`background`, `mdRendering.boldColor/italicColor`) and
 *  `colors`. A null/absent override = the theme's color. */
export function effectiveColors(
	theme: Theme,
	appearance: Pick<AppearanceSettings, "background" | "colors" | "mdRendering"> | undefined,
): ThemeColors {
	const out: ThemeColors = { ...theme.colors };
	if (!appearance) return out;
	if (isHex(appearance.background)) out.background = appearance.background;
	if (isHex(appearance.mdRendering?.boldColor)) out.bold = appearance.mdRendering.boldColor;
	if (isHex(appearance.mdRendering?.italicColor)) out.italic = appearance.mdRendering.italicColor;
	for (const key of COLOR_OVERRIDE_KEYS) {
		const v = appearance.colors?.[key];
		if (isHex(v)) out[key] = v;
	}
	return out;
}

/** Shift every channel by `add`, clamped to 0–255 (always #rrggbb out). */
export function shiftHex(hex: string, add: number): string {
	const n = hex.length === 4
		? hex.slice(1).split("").map((c) => parseInt(c + c, 16))
		: [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
	return `#${n.map((c) => Math.min(255, Math.max(0, c + add)).toString(16).padStart(2, "0")).join("")}`;
}

/** The hover surface sits one step off `surface`: lighter on dark,
 *  darker on light (#1c1c1c → #2a2a2a, the original hand-picked hover). */
const HOVER_STEP = 14;

/** THE adapter: 12 theme colors → the CSS variables set on <html>.
 *  `--accent` stays the shadcn HOVER surface (derived from `surface`, so
 *  hovers never turn the highlight color); the theme's accent is
 *  `--lh-accent` (ring, toggles, the selected theme card). */
export function themeVars(c: ThemeColors, mode: ThemeMode): Record<string, string> {
	return {
		"--background": c.background,
		"--foreground": c.text,
		"--card": c.surface,
		"--card-foreground": c.text,
		"--popover": c.surface,
		"--popover-foreground": c.text,
		"--primary": c.text,
		"--primary-foreground": c.background,
		"--secondary": c.surface,
		"--secondary-foreground": c.text,
		"--muted": c.surface,
		"--muted-foreground": c.textMuted,
		"--accent": shiftHex(c.surface, mode === "dark" ? HOVER_STEP : -HOVER_STEP),
		"--accent-foreground": c.text,
		"--destructive": c.error,
		"--border": c.border,
		"--input": c.border,
		"--ring": c.accent,
		"--lh-accent": c.accent,
		"--lh-line-strong": c.text,
		"--lh-ink-strong": c.bold,
		"--lh-ink-italic": c.italic,
		"--lh-ink-code": c.code,
		"--lh-error": c.error,
		"--lh-success": c.success,
		"--lh-warning": c.warning,
		// The teaching assistant's tip color: one blue per mode, beside the
		// theme's error and warning (not a theme color of its own).
		"--lh-info": mode === "dark" ? "#7aa7e0" : "#3f72b8",
	};
}
