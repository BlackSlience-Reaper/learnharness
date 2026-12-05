import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { QuestionDock } from "../components/question-dock.tsx";
import type { QuestionAnswerData, QuizToolInput, ExplainToolInput, AskToolInput } from "../src/core/question-core.ts";

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, {
	window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true,
	requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
	cancelAnimationFrame: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
});
const frames = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });

const TEMPLATE = "令 $a=0\\,\\text{V}$，则 $b=$ ___ V";
const SHOWN = "令 a=0 V，则 b= ___ V";

async function mount(toolName: "quiz" | "explain" | "ask_user_question", input: unknown, extra: Partial<React.ComponentProps<typeof QuestionDock>> = {}) {
	const host = document.createElement("div"); document.body.append(host);
	const root = createRoot(host);
	const submitted: QuestionAnswerData[] = [];
	await act(async () => root.render(<QuestionDock toolName={toolName} toolCallId="q1"
		input={input as QuizToolInput | ExplainToolInput | AskToolInput}
		expanded onExpand={() => {}} onSubmit={answer => { submitted.push(answer); }} dictationClaim={false} {...extra} />));
	const field = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"] [data-file-path-input]`)!;
	const type = async (id: string, value: string) => act(async () => {
		field(id).textContent = value;
		field(id).dispatchEvent(new window.Event("input", { bubbles: true }));
	});
	const submit = async () => act(async () => {
		host.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
	});
	const close = async () => { await act(async () => root.unmount()); host.remove(); };
	return { host, field, type, submit, submitted, close };
}

const quiz = { question: "Q", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }], explanation: "e", correctAnswer: "a", thinkingTemplate: TEMPLATE };

test("a choice card's thinking field opens with the template, math as plain text", async () => {
	const dock = await mount("quiz", quiz);
	try {
		assert.equal(dock.field("thinking-field").textContent, SHOWN);
	} finally { await dock.close(); }
});

test("an untouched template is sent as no thinking; a filled one is sent", async () => {
	const dock = await mount("quiz", quiz);
	try {
		await act(async () => { dock.host.querySelector<HTMLButtonElement>('[role="radio"]')!.click(); });
		await dock.submit();
		assert.equal(dock.submitted.length, 1);
		assert.equal(dock.submitted[0]!.thinking, undefined);
	} finally { await dock.close(); }
	const filled = await mount("quiz", quiz);
	try {
		await act(async () => { filled.host.querySelector<HTMLButtonElement>('[role="radio"]')!.click(); });
		await filled.type("thinking-field", "令 a=0 V，则 b= 20 V");
		await filled.submit();
		assert.equal(filled.submitted[0]!.thinking, "令 a=0 V，则 b= 20 V");
	} finally { await filled.close(); }
});

test("a restored draft wins over the template", async () => {
	const dock = await mount("quiz", quiz, {
		initialDraft: { selection: { selected: new Set(), otherSelected: false, dontKnow: false }, thinking: "my own words", other: "", text: "", confidenceIndex: 2 },
	});
	try {
		assert.equal(dock.field("thinking-field").textContent, "my own words");
	} finally { await dock.close(); }
});

test("a free-text card puts the template in Your answer, and the bare template cannot be submitted", async () => {
	const dock = await mount("ask_user_question", { question: "Q", thinkingTemplate: TEMPLATE });
	try {
		assert.equal(dock.field("answer-field").textContent, SHOWN);
		const button = () => dock.host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
		assert.equal(button().disabled, true);
		await dock.submit();
		assert.equal(dock.submitted.length, 0);
		await dock.type("answer-field", "令 a=0 V，则 b= 20 V");
		assert.equal(button().disabled, false);
		await dock.submit();
		assert.equal(dock.submitted[0]!.text, "令 a=0 V，则 b= 20 V");
	} finally { await dock.close(); }
});

test("a numeric card keeps the answer line empty and templates the thinking", async () => {
	const dock = await mount("explain", { question: "Q", correctAnswer: "c", format: "numeric", finalAnswer: "5 V", thinkingTemplate: TEMPLATE });
	try {
		assert.equal(dock.field("numeric-answer-field").textContent, "");
		assert.equal(dock.field("thinking-field").textContent, SHOWN);
	} finally { await dock.close(); }
});

test("the templated field takes focus once the card is open", async () => {
	const dock = await mount("quiz", quiz);
	try {
		// linkedom tracks no focus: count the field's focus() calls.
		let focused = 0;
		dock.field("thinking-field").focus = () => { focused++; };
		await frames();
		assert.equal(focused, 1);
	} finally { await dock.close(); }
});

test("a collapsed card takes no focus", async () => {
	const dock = await mount("quiz", quiz, { expanded: false });
	try {
		let focused = 0;
		dock.field("thinking-field").focus = () => { focused++; };
		await frames();
		assert.equal(focused, 0);
	} finally { await dock.close(); }
});

test("no template: fields open empty as before", async () => {
	const { thinkingTemplate: _, ...plain } = quiz;
	const dock = await mount("quiz", plain);
	try {
		assert.equal(dock.field("thinking-field").textContent, "");
	} finally { await dock.close(); }
});
