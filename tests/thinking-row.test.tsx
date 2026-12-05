/**
 * Claude-style thinking rows (owner, 2026-12-05): inside a fold group the
 * teacher's thinking is one line, the start of the thought, that unfolds in
 * place; the opened group is one box of rows.
 */
import React, { act } from "react";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_THEME } from "../src/core/index.ts";
import { AppearanceProvider } from "../components/settings/appearance.tsx";
import { applyExpandByDefault } from "../components/disclosure-store.ts";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "../components/ai-elements/reasoning.tsx";
import { InToolRunGroupContext, thinkingPreview } from "../components/thinking-preview.ts";
import { ToolRunGroup } from "../components/tool-run-group.tsx";

(globalThis as Record<string, unknown>).React = React;
const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, {
	window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true, fetch: async () => Response.json({ themes: [DEFAULT_THEME] }),
	getComputedStyle: () => ({ animationName: "none", getPropertyValue: () => "" }),
	requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout,
});

describe("thinkingPreview", () => {
	it("takes the first line with words", () => {
		assert.equal(thinkingPreview("\n\n  The learner paused on question 18.\nNext I draw."), "The learner paused on question 18.");
	});
	it("takes the Markdown marks off", () => {
		assert.equal(thinkingPreview("## **Plan**: check `R_L` and $U_2$"), "Plan: check R_L and U_2");
		assert.equal(thinkingPreview("- a *quick* [look](https://x.test)"), "a quick look");
		assert.equal(thinkingPreview("> 1. quoted step"), "quoted step");
		assert.equal(thinkingPreview("Ripple \\(\\Delta U\\) is small"), "Ripple \\Delta U is small");
	});
	it("skips lines with no words of their own", () => {
		assert.equal(thinkingPreview("```tikz\n\\draw (0,0);\n```"), "\\draw (0,0);");
		assert.equal(thinkingPreview("$$\nU_O = 1.2 U_2\n$$"), "U_O = 1.2 U_2");
		assert.equal(thinkingPreview("---\n**\n"), "");
	});
	it("is empty while there are no words yet", () => {
		assert.equal(thinkingPreview(""), "");
		assert.equal(thinkingPreview("  \n "), "");
	});
});

const block = (text: string, isStreaming = false) => (
	<Reasoning isStreaming={isStreaming}><ReasoningTrigger /><ReasoningContent>{text}</ReasoningContent></Reasoning>
);
const inGroup = (node: React.ReactNode, agentThinking = false) => renderToStaticMarkup(
	<AppearanceProvider initialAppearance={{ expandByDefault: { agentThinking } }} initialTheme={DEFAULT_THEME}>
		<InToolRunGroupContext.Provider value={true}>{node}</InToolRunGroupContext.Provider>
	</AppearanceProvider>,
);

describe("the thinking row inside a group", () => {
	it("folded: one line with the thought's start, no Agent's thinking label", () => {
		const html = inGroup(block("**First** I check the bridge.\n\nThen the capacitor."));
		assert.ok(html.includes('data-testid="thinking-row"'));
		assert.ok(html.includes("First I check the bridge."));
		assert.ok(!html.includes("Then the capacitor."), "only the first line");
		assert.ok(!html.includes("Agent’s thinking"));
	});
	it("streaming with no words yet: Thinking…; settled with none: Thought", () => {
		assert.ok(inGroup(block("", true)).includes("Thinking…"));
		assert.ok(inGroup(block("")).includes("Thought"));
	});
	it("the setting opens it: the full text, with a fold button", () => {
		const html = inGroup(block("First line.\n\nSecond line."), true);
		assert.ok(html.includes("Second line."));
		assert.ok(html.includes('aria-label="Fold thinking"'));
	});
	it("a recap keeps its own row", () => {
		const html = inGroup(<Reasoning startCollapsed><ReasoningTrigger /><ReasoningContent>Recap text.</ReasoningContent></Reasoning>);
		assert.ok(!html.includes('data-testid="thinking-row"'));
		assert.ok(html.includes("Agent’s thinking"));
	});
	it("outside a group nothing changes", () => {
		const html = renderToStaticMarkup(<AppearanceProvider initialAppearance={undefined} initialTheme={DEFAULT_THEME}>{block("Plain.")}</AppearanceProvider>);
		assert.ok(!html.includes('data-testid="thinking-row"'));
		assert.ok(html.includes("Agent’s thinking"));
	});

	it("a click unfolds it in place and the chevron folds it back", async () => {
		applyExpandByDefault("agentThinking", false);
		const { createRoot } = await import("react-dom/client");
		const host = document.createElement("div");
		document.body.append(host);
		const root = createRoot(host);
		await act(async () => root.render(
			<AppearanceProvider initialAppearance={{ expandByDefault: { agentThinking: false } }} initialTheme={DEFAULT_THEME}>
				<ToolRunGroup summary="thought" liveLabel={null}><div>{block("Opening line.\n\nMore detail.")}</div></ToolRunGroup>
			</AppearanceProvider>,
		));
		try {
			await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="tool-run-group"] > button')!.click());
			const row = () => host.querySelector<HTMLButtonElement>('[data-testid="thinking-row"]')!;
			assert.equal(row().getAttribute("aria-expanded"), "false");
			assert.ok(!host.textContent!.includes("More detail."));
			await act(async () => row().click());
			assert.equal(row().getAttribute("aria-expanded"), "true");
			assert.ok(host.textContent!.includes("More detail."));
			await act(async () => row().click());
			assert.equal(row().getAttribute("aria-expanded"), "false");
			assert.ok(!host.textContent!.includes("More detail."));
		} finally {
			await act(async () => root.unmount());
			host.remove();
		}
	});
});
