/**
 * Picking a theme over the real settings route and disk adapter
 * (framework-free Request/Response): a switch keeps my overrides, a
 * saved id from a retired preset heals on an unrelated edit, and a new
 * unknown id is refused. This file OWNS its temp LH_DATA_DIR (set before
 * any config-loading import — config.ts reads it at module load).
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-theme-put-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { PUT: putSection } = await import("../app/api/settings/[section]/route.ts");
const { readSettingsRecord, writeSettingsRecord, readThemeBoot } = await import("../src/server/index.ts");
const { BUILTIN_THEMES } = await import("../src/core/index.ts");
const { AppearanceProvider, appearanceVars, resolveAppearance } = await import("../components/settings/appearance.tsx");
const { AppearanceSection } = await import("../components/settings/appearance-section.tsx");

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));
beforeEach(() => writeSettingsRecord({ version: 1 }));

const put = (section: string, body: unknown) =>
	putSection(
		new Request(`http://x/api/settings/${section}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
		{ params: Promise.resolve({ section }) },
	);

/** The Settings section exactly as the app mounts it after a reload. */
function renderSection(): string {
	const { appearance, theme } = readThemeBoot();
	return renderToStaticMarkup(
		React.createElement(InteractionLayersProvider, null,
			React.createElement(AppearanceProvider, { initialAppearance: appearance, initialTheme: theme },
				React.createElement(AppearanceSection, { appearance, onSectionChange: () => true }))),
	);
}
const pressed = (html: string, id: string) => {
	const i = html.indexOf(`data-testid="theme-card-${id}"`);
	return html.slice(html.lastIndexOf("<", i), html.indexOf(">", i)).includes('aria-pressed="true"');
};

const claudeLight = BUILTIN_THEMES.find((t) => t.id === "claude-light")!;

describe("picking a theme keeps my overrides; retired ids heal; unknown ids are refused", () => {
	it("the background override survives the switch and paints over Claude Light", async () => {
		writeSettingsRecord({ version: 1, appearance: { background: "#101010" } });
		// The theme cards compose the whole section with the new id.
		const res = await put("appearance", { ...readSettingsRecord()!.appearance, theme: "claude-light" });
		assert.equal(res.status, 200);
		const stored = readSettingsRecord()!.appearance!;
		assert.equal(stored.theme, "claude-light");
		assert.equal(stored.background, "#101010");

		const html = renderSection();
		assert.ok(pressed(html, "claude-light"));
		assert.ok(!pressed(html, "claude-dark"));

		const { theme } = readThemeBoot();
		assert.equal(theme.mode, "light");
		const vars = appearanceVars(resolveAppearance(stored), theme);
		assert.equal(vars["--background"], "#101010");
		assert.equal(vars["--card"], claudeLight.colors.surface);
		assert.equal(vars["--foreground"], claudeLight.colors.text);
		assert.equal(vars["--lh-success"], claudeLight.colors.success);
	});

	for (const [retired, healed] of [["rose-pine-dawn", "claude-light"], ["catppuccin-mocha", "claude-dark"]] as const) {
		it(`a saved retired id (${retired}) heals to ${healed} while other appearance edits save`, async () => {
			writeSettingsRecord({ version: 1, appearance: { theme: retired, background: "#123456", codeLigatures: true } });
			assert.equal(readThemeBoot().theme.id, healed);
			const res = await put("appearance", { ...readSettingsRecord()!.appearance, proseFontSize: 20 });
			assert.equal(res.status, 200);
			assert.deepEqual(readSettingsRecord()!.appearance, {
				theme: healed, background: "#123456", codeLigatures: true, proseFontSize: 20,
			});
			assert.equal((await put("appearance", { theme: "another-missing" })).status, 400, "new unknown selections still fail");
			assert.equal((await put("appearance", { theme: "gruvbox-dark" })).status, 400, "a retired id cannot be newly selected");
		});
	}

	it("an unknown theme id is refused and the record is untouched", async () => {
		const res = await put("appearance", { theme: "no-such-theme" });
		assert.equal(res.status, 400);
		assert.match(((await res.json()) as { error: string }).error, /unknown theme "no-such-theme"/);
		assert.equal(readSettingsRecord()!.appearance, undefined);
	});
});
