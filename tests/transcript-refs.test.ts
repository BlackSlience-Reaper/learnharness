import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSubagentSteer } from "../src/core/contracts.ts";
import { toLlmMessages, type LhMessage } from "../src/core/native-messages.ts";
import { refLabelOfHref, refLabelOfMessage, refLabelsInText, transcriptRefsOf } from "../src/core/transcript-refs.ts";

const demo = (job: string, html = "<p>demo</p>") =>
	buildSubagentSteer({ id: job, kind: "demo", toolCallId: `call_${job}` }, { title: "Bridge rectifier", html, notes: "ok" } as never) as LhMessage;
const figure = (job: string, svg = "<svg/>") =>
	buildSubagentSteer({ id: job, kind: "visual", toolCallId: `call_${job}` }, { svg, notes: "ok" } as never) as LhMessage;
const research = (job: string) =>
	buildSubagentSteer({ id: job, kind: "research", toolCallId: `call_${job}` }, { brief: "b", sources: [{ url: "u" }] } as never) as LhMessage;
const result = (toolCallId: string, toolName: string, details: unknown, isError = false) => ({
	id: `r_${toolCallId}_${isError}`,
	role: "toolResult",
	toolCallId,
	toolName,
	content: [{ type: "text", text: `${toolName} result` }],
	details,
	isError,
	timestamp: 1,
}) as unknown as LhMessage;
const user = (text: string) => ({ id: `u_${text}`, role: "user", content: text, timestamp: 1 }) as unknown as LhMessage;

const record: LhMessage[] = [
	user("hi"),
	demo("j1"),
	demo("j2", ""), // failed build: no label
	figure("j3"),
	research("j4"), // not referenceable
	result("img1", "show_image", { snapshotId: "x" }),
	result("img2", "show_image", null, true), // failed: no label
	result("q1", "quiz", { answer: "A" }),
	result("q2", "quiz", null), // the posed placeholder: no label
	result("q3", "probe", { answer: "B" }),
	result("q3", "probe", { answer: "B" }), // a second result for the same call counts once
	demo("j5"),
	result("r1", "read", { text: "file" }),
];

describe("transcript reference labels", () => {
	it("numbers each kind from 1 in record order, skipping failures and unanswered questions", () => {
		assert.deepEqual(transcriptRefsOf(record), [
			{ label: "demo-1", kind: "demo", key: "steer_j1" },
			{ label: "figure-1", kind: "figure", key: "steer_j3" },
			{ label: "image-1", kind: "image", key: "img1" },
			{ label: "question-1", kind: "question", key: "q1" },
			{ label: "question-2", kind: "question", key: "q3" },
			{ label: "demo-2", kind: "demo", key: "steer_j5" },
		]);
	});

	it("keeps earlier labels when the record grows", () => {
		const grown = [...record, demo("j6"), result("q9", "explain", { answer: "C" })];
		const before = transcriptRefsOf(record);
		assert.deepEqual(transcriptRefsOf(grown).slice(0, before.length), before);
		assert.equal(refLabelOfMessage(grown, grown.at(-2)!), "demo-3");
		assert.equal(refLabelOfMessage(grown, grown.at(-1)!), "question-3");
		assert.equal(refLabelOfMessage(grown, record[0]!), null);
	});

	it("reads only well-formed reference hrefs", () => {
		assert.equal(refLabelOfHref("#demo-2"), "demo-2");
		assert.equal(refLabelOfHref("#question-14"), "question-14");
		for (const href of ["#demo-0", "#demo-02", "demo-2", "#chart-1", "#demo-2x", "https://a.com/#demo-2", undefined, 3]) {
			assert.equal(refLabelOfHref(href), null, String(href));
		}
	});

	it("lists a text's linked labels in order, each once", () => {
		assert.deepEqual(
			refLabelsInText("Open [the demo](#demo-2), then [the figure](#figure-1) and [the demo again](#demo-2); [site](https://x.y)."),
			["demo-2", "figure-1"],
		);
	});
});

describe("reference labels on the model wire", () => {
	const wire = toLlmMessages(record as never);
	const text = (message: unknown) => JSON.stringify((message as { content: unknown }).content);

	it("tells the model each delivered demo and figure's label", () => {
		assert.match(text(wire[1]), /Reference label: demo-1\. To point the learner back to this demo later, link it in your text as \[words\]\(#demo-1\)\./);
		assert.match(text(wire[3]), /Reference label: figure-1\. .*this figure/);
		assert.doesNotMatch(text(wire[2]), /Reference label/, "a failed build has no label");
		assert.doesNotMatch(text(wire[4]), /Reference label/, "research is not referenceable");
	});

	it("appends the label to shown images and answered questions only", () => {
		const results = wire.filter((m) => m.role === "toolResult") as Array<{ toolCallId: string; content: Array<{ text?: string }> }>;
		const labelOf = (id: string, nth = 0) => results.filter((r) => r.toolCallId === id)[nth]!.content.map((c) => c.text ?? "").join("|");
		assert.match(labelOf("img1"), /\|Reference label: image-1\./);
		assert.match(labelOf("q1"), /\|Reference label: question-1\./);
		assert.match(labelOf("q3"), /Reference label: question-2\./);
		for (const id of ["img2", "q2", "r1"]) assert.doesNotMatch(labelOf(id), /Reference label/, id);
	});

	it("leaves the record untouched", () => {
		assert.equal((record[5] as unknown as { content: unknown[] }).content.length, 1);
		assert.doesNotMatch(String((record[1] as unknown as { content: string }).content), /Reference label/);
	});
});
