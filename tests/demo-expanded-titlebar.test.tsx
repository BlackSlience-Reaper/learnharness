import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";

// The expanded demo covers the whole window, so in the desktop app its
// header row sits where the window's title bar is: under the native
// min/max/close (Windows/Linux), beside the traffic lights (macOS), and
// over the page's own top-bar drag band. Owner, 2026-12-05: "这个demo放大后
// 没法点到" — the invert/download/collapse buttons could not be clicked.
const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, {
	window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true,
	ResizeObserver: class { observe() {} disconnect() {} },
	requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
	cancelAnimationFrame: (id: number) => clearTimeout(id),
});

const { DemoOutputCard } = await import("../components/artifacts/demo-card.tsx");

it("expanded, the demo header is the window's title bar: a drag band clear of the native window controls", async () => {
	const host = document.createElement("div");
	document.body.appendChild(host);
	const root = createRoot(host);
	try {
		await act(async () => root.render(<DemoOutputCard output={{ title: "Sweep", html: "<p>demo</p>" }} />));
		const card = host.querySelector<HTMLElement>('[data-testid="demo-card"]')!;
		const header = () => card.firstElementChild as HTMLElement;
		// In the lesson the card is plain: no window chrome of its own.
		for (const token of ["lh-drag", "lh-no-drag", "lh-wco-gutter", "lh-native-window-clearance"]) {
			assert.ok(!card.className.split(" ").includes(token), token);
			assert.ok(!header().className.split(" ").includes(token), token);
		}

		await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="demo-expand"]')!.click());
		assert.equal(card.dataset.expanded, "");
		// The page's top-bar drag band underneath must not leak through:
		// drag regions ignore z-order, so the card subtracts it.
		assert.ok(card.className.split(" ").includes("lh-no-drag"));
		// The header re-adds the drag for its own 60px band (its buttons carve
		// out automatically) and reserves the native controls' gutters.
		const tokens = header().className.split(" ");
		for (const token of ["lh-drag", "h-15", "lh-wco-gutter", "lh-native-window-clearance"]) assert.ok(tokens.includes(token), token);
		for (const id of ["toggle-invert-demo-brightness", "demo-download", "demo-expand"]) {
			const button = header().querySelector(`[data-testid="${id}"]`);
			assert.equal(button?.tagName, "BUTTON", `${id} is a native button inside the drag band (auto carve-out)`);
		}

		await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="demo-expand"]')!.click());
		assert.equal(card.hasAttribute("data-expanded"), false);
		assert.ok(!header().className.split(" ").includes("lh-drag"));
	} finally {
		await act(async () => root.unmount());
		host.remove();
	}
});

it("the drag band's auto carve-out covers native buttons, which the expanded header relies on", () => {
	const css = fs.readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
	assert.match(css, /\.lh-electron \.lh-drag :is\(button,/);
	assert.match(css, /\.lh-electron \.lh-no-drag \{\s*-webkit-app-region: no-drag;/);
});
