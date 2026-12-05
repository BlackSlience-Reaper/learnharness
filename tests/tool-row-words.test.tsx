/**
 * Tool rows in the teacher's fold group read "Verb  target", like Claude
 * (components/tool-row-words.ts, artifacts/tool-call-card.tsx).
 */
import React from "react";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { toolRowWords } from "../components/tool-row-words.ts";
import { ToolCallCard } from "../components/artifacts/tool-call-card.tsx";

(globalThis as Record<string, unknown>).React = React;

describe("toolRowWords", () => {
	it("past tense when done, present while running", () => {
		assert.deepEqual(toolRowWords("read", { path: "notes.md" }, false), { verb: "Read", target: "notes.md" });
		assert.deepEqual(toolRowWords("read", { path: "notes.md" }, true), { verb: "Reading", target: "notes.md" });
	});
	it("each quiet tool names what it acted on", () => {
		assert.deepEqual(toolRowWords("ls", {}, false), { verb: "Listed", target: "~" });
		assert.deepEqual(toolRowWords("find", { pattern: "*.md" }, false), { verb: "Searched files", target: "*.md" });
		assert.deepEqual(toolRowWords("grep", { pattern: "ripple" }, false), { verb: "Searched", target: "ripple" });
		assert.deepEqual(toolRowWords("memory_read", {}, false), { verb: "Read memory", target: "index" });
		assert.deepEqual(toolRowWords("memory_read", { topic: "circuits" }, true), { verb: "Reading memory", target: "circuits" });
		assert.deepEqual(toolRowWords("list_sessions", {}, false), { verb: "Listed sessions", target: "" });
		assert.deepEqual(toolRowWords("list_propositions", { session: "chat_1" }, false), { verb: "Checked session", target: "chat_1" });
		assert.deepEqual(toolRowWords("show_image", { path: "a.png" }, false), { verb: "Showed image", target: "a.png" });
		assert.deepEqual(toolRowWords("mystery", {}, false), { verb: "Used mystery", target: "" });
	});
});

describe("the tool row", () => {
	const card = (part: Record<string, unknown>) => renderToStaticMarkup(<ToolCallCard part={{ toolCallId: "t", ...part } as never} />);
	it("reads verb then target, no uppercase tool name", () => {
		const html = card({ type: "tool-read", state: "output-available", input: { path: "notes.md" }, output: "hi" });
		assert.match(html, /data-testid="tool-call-verb"[^>]*>Read</);
		assert.match(html, /data-testid="tool-call-target"[^>]*>notes\.md</);
		assert.doesNotMatch(html, /uppercase tracking-wide[^>]*>read</);
	});
	it("present tense while running; the verb turns red on an error", () => {
		assert.match(card({ type: "tool-grep", state: "input-available", input: { pattern: "ripple" } }), /tool-call-verb"[^>]*>Searching</);
		assert.match(card({ type: "tool-read", state: "output-error", input: { path: "x" }, errorText: "nope" }), /tool-call-verb" class="shrink-0 text-error">Read</);
	});
});

describe("the group header", async () => {
	const { ToolRunGroup } = await import("../components/tool-run-group.tsx");
	const header = (props: { liveLabel: string | null; startedAt?: number }) =>
		renderToStaticMarkup(<ToolRunGroup summary="Read 1 file" {...props}><div /></ToolRunGroup>);
	it("live: the current action and the time since the group's step started, no summary", () => {
		const html = header({ liveLabel: "Reading notes.md", startedAt: Date.now() - 154_000 });
		assert.ok(html.includes("Reading notes.md"));
		assert.match(html, /data-testid="tool-run-elapsed"[^>]*>2m 3[45]s</);
		assert.ok(!html.includes("Read 1 file"));
	});
	it("done: the summary, no time", () => {
		const html = header({ liveLabel: null, startedAt: Date.now() - 5_000 });
		assert.ok(html.includes("Read 1 file"));
		assert.ok(!html.includes("tool-run-elapsed"));
	});
});
