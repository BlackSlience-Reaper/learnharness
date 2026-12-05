/**
 * First paint follows the theme end to end: the record on a temp
 * LH_DATA_DIR → readThemeBoot (exactly what app/layout.tsx
 * spreads on <html>; the layout itself imports CSS and next/font, so it
 * cannot load under tsx) → the server-rendered <html>. And the status
 * chrome speaks the theme's tokens.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-layout-theme-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { readThemeBoot, writeSettingsRecord } = await import("../src/server/index.ts");
const { AnsweredCard } = await import("../components/answered-card.tsx");

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

/** The <html> the layout renders from a boot (className + style). */
function html(): string {
	const { theme, vars } = readThemeBoot();
	return renderToStaticMarkup(
		<html className={theme.mode} style={vars as React.CSSProperties}>
			<body />
		</html>,
	);
}

describe("first paint follows the theme", () => {
	it("a retired light id (Rosé Pine Dawn) renders Claude Light; overrides paint over it", () => {
		writeSettingsRecord({ version: 1, appearance: { theme: "rose-pine-dawn", colors: { warning: "#123456" } } });
		const out = html();
		assert.match(out, /<html class="light"/);
		assert.match(out, /--background:#faf9f5/);
		assert.match(out, /--foreground:#3d3d3a/);
		assert.match(out, /--lh-warning:#123456/);
	});

	it("no record = the Claude Dark theme", () => {
		fs.rmSync(path.join(TMP_DATA, "settings.json"), { force: true });
		const out = html();
		assert.match(out, /<html class="dark"/);
		assert.match(out, /--background:#262624/);
	});
});

describe("status chrome speaks the theme tokens", () => {
	it("an answered quiz's correct chip uses the success token", () => {
		const out = renderToStaticMarkup(
			<AnsweredCard
				answer={{
					kind: "quiz", questionText: "2+2?", options: [{ index: 1, label: "4" }, { index: 2, label: "5" }],
					answers: [{ index: 1, label: "4", value: "a" }], correct: true, correctIndices: [1], dontKnow: false,
					answeredAt: "synthetic",
				}}
			/>,
		);
		assert.match(out, /data-slot="status-badge"[^>]*color:var\(--lh-success\);background-color:color-mix\(in oklab, var\(--lh-success\) 15%, transparent\)/);
		assert.doesNotMatch(out, /green-500/);
	});
});
