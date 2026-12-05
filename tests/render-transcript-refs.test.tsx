/**
 * Transcript reference links (components/transcript-refs.tsx): static HTML
 * via react-dom/server, the render-markdown idiom. tsx uses the classic JSX
 * transform, so React must be a global.
 */

import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { buildSubagentSteer } from "../src/core/contracts.ts";
import { projectView, type LhMessage } from "../src/core/index.ts";
import { TranscriptRefsProvider, TranscriptText, resolveTranscriptRefs } from "../components/transcript-refs.tsx";

const assistant = (id: string, calls: Array<{ id: string; name: string; arguments: unknown }>) => ({
	id,
	role: "assistant",
	content: calls.map((call) => ({ type: "toolCall", ...call })),
	api: "x", provider: "x", model: "x",
	usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	stopReason: "toolUse",
	timestamp: 1,
}) as unknown as LhMessage;
const result = (toolCallId: string, toolName: string, details: unknown) => ({
	id: `r_${toolCallId}`, role: "toolResult", toolCallId, toolName,
	content: [{ type: "text", text: "ok" }], details, isError: false, timestamp: 1,
}) as unknown as LhMessage;

const record: LhMessage[] = [
	buildSubagentSteer({ id: "j1", kind: "demo", toolCallId: "d1" }, { title: "Bridge rectifier", html: "<p>demo</p>", notes: "" } as never) as LhMessage,
	assistant("a1", [{ id: "q1", name: "ask_user_question", arguments: { question: "Which?", options: ["A", "B"] } }]),
	result("q1", "ask_user_question", { selected: [0] }),
];
const view = projectView(record);

function render(text: string): string {
	return renderToStaticMarkup(
		<TranscriptRefsProvider record={record} view={view}>
			<TranscriptText>{text}</TranscriptText>
		</TranscriptRefsProvider>,
	);
}

describe("transcript reference links", () => {
	it("resolves each label to the item the transcript shows", () => {
		const resolved = resolveTranscriptRefs(record, view);
		assert.deepEqual([...resolved.keys()], ["demo-1", "question-1"]);
		assert.equal(resolved.get("demo-1")!.kind, "demo");
		assert.equal((resolved.get("demo-1") as { message: { id: string } }).message.id, "steer_j1");
		assert.equal((resolved.get("question-1") as { part: { toolCallId: string } }).part.toolCallId, "q1");
	});

	it("renders a resolvable link as a closed chip with the teacher's words", () => {
		const html = render("打开 [桥式整流 + 电容滤波](#demo-1) 演示：");
		assert.match(html, /<button[^>]*data-testid="transcript-ref-chip"[^>]*data-ref-label="demo-1"[^>]*aria-expanded="false"/);
		assert.match(html, /<span>桥式整流 \+ 电容滤波<\/span>/);
		assert.doesNotMatch(html, /transcript-ref-copy/, "nothing opens until clicked");
	});

	it("shows an unknown label's words as plain text", () => {
		const html = render("See [the old demo](#demo-9).");
		assert.doesNotMatch(html, /transcript-ref-chip|href=/);
		assert.match(html, /the old demo/);
	});

	it("leaves ordinary links to Streamdown", () => {
		const html = render("See [the docs](https://example.com) and [the question](#question-1).");
		assert.match(html, /data-streamdown="link"[^>]*>the docs</);
		assert.match(html, /data-ref-label="question-1"/);
	});

	it("shows the words only outside a transcript", () => {
		const html = renderToStaticMarkup(<TranscriptText>{"[the demo](#demo-1)"}</TranscriptText>);
		assert.doesNotMatch(html, /transcript-ref-chip/);
		assert.match(html, /the demo/);
	});
});
