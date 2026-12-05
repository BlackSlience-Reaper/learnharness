/**
 * The theme wave's pure core (src/core/themes.ts): the two presets and
 * the retired-id mapping, the theme → CSS-token adapter (Claude Dark
 * pinned against the app/globals.css literals), and override precedence
 * across the two override homes.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
	BUILTIN_THEMES,
	DEFAULT_THEME,
	DEFAULT_THEME_ID,
	effectiveColors,
	isBuiltinThemeId,
	resolveTheme,
	THEME_COLOR_KEYS,
	themeVars,
} from "../src/core/index.ts";

const claudeDark = BUILTIN_THEMES.find((t) => t.id === "claude-dark")!;
const claudeLight = BUILTIN_THEMES.find((t) => t.id === "claude-light")!;

describe("presets", () => {
	it("two presets, unique ids, every color a hex; Claude Dark is the default", () => {
		assert.deepEqual(BUILTIN_THEMES.map((t) => [t.id, t.name, t.mode]), [
			["claude-dark", "Claude Dark", "dark"],
			["claude-light", "Claude Light", "light"],
		]);
		for (const t of BUILTIN_THEMES) {
			assert.deepEqual(Object.keys(t.colors).sort(), [...THEME_COLOR_KEYS].sort(), t.id);
			for (const key of THEME_COLOR_KEYS) assert.match(t.colors[key], /^#[0-9a-f]{6}$/i, `${t.id}.${key}`);
			assert.equal(isBuiltinThemeId(t.id), true, t.id);
		}
		assert.equal(DEFAULT_THEME_ID, "claude-dark");
		assert.equal(DEFAULT_THEME, claudeDark);
		assert.equal(claudeDark.colors.background, "#262624");
		assert.equal(claudeLight.colors.background, "#faf9f5");
	});

	it("retired light ids resolve to Claude Light; every other unknown or retired id to Claude Dark", () => {
		assert.equal(resolveTheme(undefined), DEFAULT_THEME);
		assert.equal(resolveTheme(null), DEFAULT_THEME);
		assert.equal(resolveTheme("claude-light"), claudeLight);
		for (const id of ["catppuccin-latte", "rose-pine-dawn", "ivory", "pastel"]) {
			assert.equal(resolveTheme(id), claudeLight, id);
			assert.equal(isBuiltinThemeId(id), false, id);
		}
		for (const id of ["default", "catppuccin-mocha", "gruvbox-dark", "rose-pine", "my-ayu", "gone"]) {
			assert.equal(resolveTheme(id), claudeDark, id);
			assert.equal(isBuiltinThemeId(id), false, id);
		}
	});
});

/** The declarations of the block opening with `selector {`. */
function cssBlock(css: string, selector: string): Map<string, string> {
	const start = css.indexOf(`${selector} {`);
	assert.ok(start >= 0, `missing ${selector}`);
	const body = css.slice(start, css.indexOf("}", start));
	const out = new Map<string, string>();
	for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim());
	return out;
}

describe("themeVars — the adapter", () => {
	it("Claude Dark reproduces app/globals.css's literals exactly", () => {
		const css = fs.readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
		const block = cssBlock(css, ":root,\n.dark");
		for (const [token, value] of Object.entries(themeVars(DEFAULT_THEME.colors, "dark"))) {
			assert.equal(block.get(token), value, token);
		}
	});

	it("the hover surface derives from surface; the theme accent goes to --lh-accent", () => {
		const dark = themeVars(claudeDark.colors, "dark");
		assert.equal(dark["--accent"], "#3e3e3c", "surface #30302e + 14 per channel");
		assert.equal(dark["--lh-accent"], claudeDark.colors.accent);
		assert.equal(dark["--ring"], claudeDark.colors.accent);
		assert.equal(themeVars(claudeLight.colors, "light")["--accent"], "#e2e0d8", "light hovers darken: surface #f0eee6 − 14");
	});

	it("emphasis and status inks come straight from the theme", () => {
		const v = themeVars(claudeDark.colors, "dark");
		assert.equal(v["--lh-ink-strong"], claudeDark.colors.bold);
		assert.equal(v["--lh-ink-italic"], claudeDark.colors.italic);
		assert.equal(v["--lh-ink-code"], claudeDark.colors.code);
		assert.equal(v["--lh-error"], claudeDark.colors.error);
		assert.equal(v["--destructive"], claudeDark.colors.error);
		assert.equal(v["--lh-success"], claudeDark.colors.success);
		assert.equal(v["--lh-warning"], claudeDark.colors.warning);
	});
});

describe("effectiveColors — overrides over the theme", () => {
	it("no overrides = the theme", () => {
		assert.deepEqual(effectiveColors(claudeDark, undefined), claudeDark.colors);
		assert.deepEqual(effectiveColors(claudeDark, { background: null, colors: { warning: null } }), claudeDark.colors);
	});

	it("each override wins from its home: background, mdRendering inks, colors", () => {
		const c = effectiveColors(claudeDark, {
			background: "#101010",
			mdRendering: { boldColor: "#ff0000", italicColor: "#00ff00" },
			colors: { warning: "#fab387", surface: "#222" },
		});
		assert.equal(c.background, "#101010");
		assert.equal(c.bold, "#ff0000");
		assert.equal(c.italic, "#00ff00");
		assert.equal(c.warning, "#fab387");
		assert.equal(c.surface, "#222");
		assert.equal(c.text, claudeDark.colors.text);
	});
});

describe("graph edges", () => {
	it("draw in each theme's muted text, never the highlight accent", () => {
		for (const t of BUILTIN_THEMES) {
			assert.equal(themeVars(t.colors, t.mode)["--muted-foreground"], t.colors.textMuted, t.id);
		}
		const view = fs.readFileSync(new URL("../components/graph-view.tsx", import.meta.url), "utf8");
		assert.match(view, /edge: tokenHex\("--muted-foreground"\)/);
	});
});
