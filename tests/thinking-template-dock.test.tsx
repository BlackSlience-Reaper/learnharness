/**
 * The thinking template in the question dock (components/question-dock.tsx,
 * components/template-fill.tsx; owner, 2026-12-05): the template is a
 * fill-in form — formatted text, math rendered, each ___ a box — in place
 * of the card's thinking field (its answer field on a free-text card).
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import type { QuestionAnswerData, QuizToolInput, ExplainToolInput, AskToolInput } from "../src/core/question-core.ts";

const dom = parseHTML("<!doctype html><html><body></body></html>");
// React sees input events (its legacy fallback otherwise ignores the boxes).
Object.assign(dom.document, { oninput: null });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
Object.assign(globalThis, {
	window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
	requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
	cancelAnimationFrame: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
});
// After the DOM globals: react-dom reads them when it loads.
const { createRoot } = await import("react-dom/client");
const { QuestionDock } = await import("../components/question-dock.tsx");
const frames = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });

const TEMPLATE = "令 $a=0\\,\\text{V}$，则 $b=$ ___ V，$c=$ ___ A";

async function mount(toolName: "quiz" | "explain" | "ask_user_question", input: unknown, extra: Partial<React.ComponentProps<typeof QuestionDock>> = {}) {
	const host = document.createElement("div"); document.body.append(host);
	const root = createRoot(host);
	const submitted: QuestionAnswerData[] = [];
	await act(async () => root.render(<QuestionDock toolName={toolName} toolCallId="q1"
		input={input as QuizToolInput | ExplainToolInput | AskToolInput}
		expanded onExpand={() => {}} onSubmit={answer => { submitted.push(answer); }} dictationClaim={false} {...extra} />));
	const field = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"] [data-file-path-input]`);
	const form = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"] [data-testid="template-fill"]`);
	const boxes = (id: string) => [...host.querySelectorAll<HTMLInputElement>(`[data-testid="${id}"] [data-template-blank]`)];
	const fill = async (id: string, index: number, value: string) => act(async () => {
		const box = boxes(id)[index]!;
		Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(box, value);
		box.dispatchEvent(new window.Event("input", { bubbles: true }));
	});
	const key = async (element: HTMLElement, init: KeyboardEventInit) => {
		const event = Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key: "", shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, isComposing: false, ...init });
		await act(async () => { element.dispatchEvent(event); });
		return event;
	};
	const submit = async () => act(async () => {
		host.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
	});
	const close = async () => { await act(async () => root.unmount()); host.remove(); };
	return { host, field, form, boxes, fill, key, submit, submitted, close };
}

const quiz = { question: "Q", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }], explanation: "e", correctAnswer: "a", thinkingTemplate: TEMPLATE };

test("a choice card's thinking is a fill-in form: formatted text with math rendered, a box per blank, no free field", async () => {
	const dock = await mount("quiz", quiz);
	try {
		assert.ok(dock.form("thinking-field"), "the form is in Your thinking");
		assert.equal(dock.field("thinking-field"), null, "no plain thinking field");
		assert.equal(dock.boxes("thinking-field").length, 2);
		assert.ok(dock.form("thinking-field")!.querySelector(".katex"), "the template's math renders");
		assert.ok(dock.form("thinking-field")!.textContent!.includes("令"));
		assert.ok(dock.host.textContent!.includes("⇥ next blank"));
	} finally { await dock.close(); }
});

test("nothing filled is sent as no thinking; filled boxes send the template with the values in it", async () => {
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
		await filled.fill("thinking-field", 0, "20");
		assert.equal(filled.boxes("thinking-field")[0]!.value, "20");
		await filled.submit();
		assert.equal(filled.submitted[0]!.thinking, "令 $a=0\\,\\text{V}$，则 $b=$ 20 V，$c=$ ___ A");
	} finally { await filled.close(); }
});

test("a restored draft of this template refills its boxes; an old plain-text draft starts empty", async () => {
	const draft = (thinking: string) => ({ initialDraft: { selection: { selected: new Set<number>(), otherSelected: false, dontKnow: false }, thinking, other: "", text: "", confidenceIndex: 2 } });
	const restored = await mount("quiz", quiz, draft("令 $a=0\\,\\text{V}$，则 $b=$ 20 V，$c=$ ___ A"));
	try {
		assert.deepEqual(restored.boxes("thinking-field").map(box => box.value), ["20", ""]);
	} finally { await restored.close(); }
	const old = await mount("quiz", quiz, draft("令 a=0 V，则 b= ___ V"));
	try {
		assert.deepEqual(old.boxes("thinking-field").map(box => box.value), ["", ""]);
		await act(async () => { old.host.querySelector<HTMLButtonElement>('[role="radio"]')!.click(); });
		await old.submit();
		assert.equal(old.submitted[0]!.thinking, undefined, "the unreadable draft is not sent");
	} finally { await old.close(); }
});

test("a free-text card puts the form in Your answer, and cannot submit until a box is filled", async () => {
	const dock = await mount("ask_user_question", { question: "Q", thinkingTemplate: TEMPLATE });
	try {
		assert.ok(dock.form("answer-field"));
		const button = () => dock.host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
		assert.equal(button().disabled, true);
		await dock.submit();
		assert.equal(dock.submitted.length, 0);
		await dock.fill("answer-field", 1, "3");
		assert.equal(button().disabled, false);
		await dock.submit();
		assert.equal(dock.submitted[0]!.text, "令 $a=0\\,\\text{V}$，则 $b=$ ___ V，$c=$ 3 A");
	} finally { await dock.close(); }
});

test("a numeric card keeps its answer line and puts the form in Your thinking", async () => {
	const dock = await mount("explain", { question: "Q", correctAnswer: "c", format: "numeric", finalAnswer: "5 V", thinkingTemplate: TEMPLATE });
	try {
		assert.equal(dock.field("numeric-answer-field")!.textContent, "");
		assert.equal(dock.boxes("thinking-field").length, 2);
	} finally { await dock.close(); }
});

test("the first empty box takes focus once the card is open; a collapsed card takes none", async () => {
	for (const expanded of [true, false]) {
		const dock = await mount("quiz", quiz, { expanded });
		try {
			// linkedom tracks no focus: count the boxes' focus() calls.
			const focused: number[] = [];
			dock.boxes("thinking-field").forEach((box, index) => { box.focus = () => { focused.push(index); }; });
			await frames();
			assert.deepEqual(focused, expanded ? [0] : []);
		} finally { await dock.close(); }
	}
});

test("Tab moves to the next box, Shift+Tab back and never past the first; Enter submits", async () => {
	const dock = await mount("quiz", quiz);
	try {
		const [first, second] = dock.boxes("thinking-field");
		const focused: string[] = [];
		first!.focus = () => { focused.push("first"); };
		second!.focus = () => { focused.push("second"); };
		first!.select = () => {}; second!.select = () => {};
		assert.equal((await dock.key(first!, { key: "Tab" })).defaultPrevented, true);
		assert.equal((await dock.key(second!, { key: "Tab", shiftKey: true })).defaultPrevented, true);
		assert.equal((await dock.key(first!, { key: "Tab", shiftKey: true })).defaultPrevented, true, "Shift+Tab stays in the form");
		// Past the last box the form lets Tab go: the dock's own Tab (to the option rows) takes it, as from the plain field.
		const rows: string[] = [];
		dock.host.querySelectorAll<HTMLElement>("[data-kbdrow]").forEach((row) => { row.focus = () => { rows.push("row"); }; });
		await dock.key(second!, { key: "Tab" });
		assert.ok(rows.length > 0, "Tab past the last box moves on to the rows");
		assert.deepEqual(focused.slice(0, 2), ["second", "first"]);
		await act(async () => { dock.host.querySelector<HTMLButtonElement>('[role="radio"]')!.click(); });
		await dock.fill("thinking-field", 0, "20");
		await dock.key(first!, { key: "Enter" });
		assert.equal(dock.submitted.length, 1);
	} finally { await dock.close(); }
});

test("no template, or a template without a blank: the plain fields as before", async () => {
	const { thinkingTemplate: _, ...plain } = quiz;
	for (const input of [plain, { ...quiz, thinkingTemplate: "no blank here" }]) {
		const dock = await mount("quiz", input);
		try {
			assert.equal(dock.form("thinking-field"), null);
			assert.equal(dock.field("thinking-field")!.textContent, "");
		} finally { await dock.close(); }
	}
});

test("the answered card shows submitted templated thinking as the filled form, read-only", async () => {
	const { AnsweredCard } = await import("../components/answered-card.tsx");
	const host = document.createElement("div"); document.body.append(host);
	const root = createRoot(host);
	const answer = {
		kind: "quiz", questionText: "Q", options: [{ index: 0, label: "A" }, { index: 1, label: "B" }],
		answers: [{ index: 0, label: "A", value: "a" }], correct: true, dontKnow: false, answeredAt: "2026-12-05T00:00:00.000Z",
		thinking: "令 $a=0\\,\\text{V}$，则 $b=$ 20 V，$c=$ ___ A",
	} as unknown as QuestionAnswerData;
	try {
		await act(async () => root.render(<AnsweredCard answer={answer} input={quiz} />));
		const boxes = [...host.querySelectorAll<HTMLInputElement>('[data-testid="your-thinking"] [data-template-blank]')];
		assert.deepEqual(boxes.map((box) => box.value), ["20", ""]);
		// linkedom keeps React's attribute casing; browsers lowercase it.
		assert.ok(boxes.every((box) => box.hasAttribute("readonly") || box.hasAttribute("readOnly")));
		assert.ok(boxes.every((box) => box.getAttribute("tabindex") === "-1"), "no Tab stop in a submitted card");
		assert.ok(host.querySelector('[data-testid="your-thinking"] .katex'), "math rendered");
		// Thinking that is not this template filled in shows as text.
		await act(async () => root.render(<AnsweredCard answer={{ ...answer, thinking: "my own words" }} input={quiz} />));
		assert.equal(host.querySelector('[data-testid="your-thinking"] [data-template-blank]'), null);
		assert.ok(host.querySelector('[data-testid="your-thinking"]')!.textContent!.includes("my own words"));
	} finally { await act(async () => root.unmount()); host.remove(); }
});
