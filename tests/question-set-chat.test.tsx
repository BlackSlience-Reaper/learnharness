import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { Chat } from "../components/chat.tsx";
import { KeyboardShortcuts } from "../components/keyboard-shortcuts.tsx";
import { useInteractionLayers, type InteractionLayersController } from "../components/interaction-layers.tsx";
import { danglingQuestionOf, newAnswerResult, type LhMessage } from "../src/core/native-messages.ts";
import type { QuestionAnswerData } from "../src/core/index.ts";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

// QUESTION SETS (owner, 2026-12-05): several questions posed in one teacher
// message walk through the dock one at a time; nothing is sent until
// Submit all, which sends every answer in call order.

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const assistant = (id: string, content: unknown[]): LhMessage => ({ id, role: "assistant", api: "openai-completions", provider: "fixture", model: "fixture", timestamp: 1, stopReason: "toolUse", usage, content } as unknown as LhMessage);
const quiz = (question: string, extra: Record<string, unknown> = {}) => ({
	type: "check", nodeId: "n1", question,
	options: [{ label: "Clockwise", value: "cw" }, { label: "Counter-clockwise", value: "ccw" }], correctAnswer: "cw", explanation: "Fixture", ...extra,
});
const ask = { question: "Which topic next?", options: [{ label: "Op-amps", value: "op" }, { label: "Filters", value: "f" }] };

/** A teaching-phase session whose last teacher message posed a set. */
function teachingSet(calls: Array<{ id: string; name: string; arguments: unknown }>): LhMessage[] {
	return [
		assistant("probe", [{ type: "toolCall", id: "pd", name: "probe_done", arguments: {} }]),
		{ id: "probe-result", role: "toolResult", toolCallId: "pd", toolName: "probe_done", content: [{ type: "text", text: "ok" }], details: { ok: true }, isError: false, timestamp: 1 } as unknown as LhMessage,
		assistant("lesson", [{ type: "text", text: "Lesson prose about current." }, ...calls.map((call) => ({ type: "toolCall", ...call }))]),
	];
}
const THREE = [
	{ id: "q1", name: "quiz", arguments: quiz("First: which way does the current flow?") },
	{ id: "q2", name: "ask_user_question", arguments: ask },
	{ id: "q3", name: "quiz", arguments: quiz("Third: and after the switch?", { type: "predict" }) },
];

interface Fixture {
	document: Document; controller: () => InteractionLayersController;
	posts: { url: string; body: { input?: Record<string, unknown> } }[];
	record: LhMessage[];
	close(): Promise<void>;
}
let open: Fixture | undefined;
afterEach(async () => { await open?.close(); open = undefined; });

async function mount(messages: LhMessage[], respond?: (url: string, body: { input?: Record<string, unknown> }) => Response | undefined): Promise<Fixture> {
	let controller!: InteractionLayersController;
	// The server's record: answers and dismissals land on it, as the routes do.
	const record = [...messages];
	const toolOf = (id: string) => {
		for (const m of record) if (m.role === "assistant") for (const block of m.content) if (block.type === "toolCall" && block.id === id) return block.name;
		return "quiz";
	};
	function Session() {
		controller = useInteractionLayers();
		return <><KeyboardShortcuts /><Chat chatId="one" title="Synthetic lesson" kind="teach" initialMessages={messages} /></>;
	}
	const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
	const savedIntersection = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
	Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} } });
	const posts: Fixture["posts"] = [];
	const fixture = await mountPluginChrome({ activate() {} }, <Session />, {
		pathname: "/chat/one",
		prepareDom(dom) {
			const prototype = dom.window.HTMLElement.prototype;
			const saved = [[dom.window, "location"], [dom.window, "localStorage"], [prototype, "getAnimations"], [prototype, "animate"], [prototype, "scrollIntoView"]]
				.map(([object, key]) => ({ object: object as object, key: key as string, descriptor: Object.getOwnPropertyDescriptor(object, key as string) }));
			const values = new Map<string, string>();
			Object.defineProperty(dom.window, "location", { configurable: true, value: new URL("http://fixture/chat/one") });
			Object.defineProperty(dom.window, "localStorage", { configurable: true, value: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) } });
			Object.defineProperty(prototype, "getAnimations", { configurable: true, value: () => [] });
			Object.defineProperty(prototype, "animate", { configurable: true, value: () => ({ cancel() {}, finish() {}, addEventListener() {}, finished: Promise.resolve(), onfinish: null }) });
			Object.defineProperty(prototype, "scrollIntoView", { configurable: true, value() {} });
			return () => {
				for (const { object, key, descriptor } of saved) { if (descriptor) Object.defineProperty(object, key, descriptor); else Reflect.deleteProperty(object, key); }
			};
		},
		fetch: async (input, init) => {
			const url = String(input);
			const body = typeof init?.body === "string" ? JSON.parse(init.body) as { input?: Record<string, unknown> } : {};
			if (init?.method === "POST") posts.push({ url, body });
			const custom = respond?.(url, body);
			if (custom) return custom;
			if (url === "/api/chat" && init?.method === "POST") {
				const event = body.input!;
				if (event.type === "answer") record.push(newAnswerResult(String(event.toolCallId), toolOf(String(event.toolCallId)), event.answer as QuestionAnswerData));
				// The last answer (or a continue) wakes the teacher: its reply lands.
				if (event.type === "continue" || danglingQuestionOf(record) === null) record.push({ ...assistant(`reply-${record.length}`, [{ type: "text", text: "Teacher reply." }]), stopReason: "stop" } as LhMessage);
				return Response.json({ ok: true });
			}
			if (url === "/api/chats/one/dismiss") {
				const event = body.input!;
				record.push(newAnswerResult(String(event.toolCallId), toolOf(String(event.toolCallId)), event.answer as QuestionAnswerData));
				return Response.json({ ok: true });
			}
			if (url === "/api/chats/one/stream") return new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
			if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
			if (url === "/api/settings") return Response.json({});
			if (url === "/api/chats/one") return Response.json({ id: "one", messages: record });
			if (url === "/api/chats/one/side-chats") return Response.json({ threads: [] });
			if (url.startsWith("/api/chats/one/question-assist")) return Response.json({ entries: [] });
			if (url === "/api/jobs?chatId=one") return Response.json({ jobs: [], turnInFlight: false });
			return Response.json({}, { status: 404 });
		},
	});
	open = {
		document: fixture.document, controller: () => controller, posts, record,
		async close() {
			await fixture.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver); else Reflect.deleteProperty(globalThis, "ResizeObserver");
			if (savedIntersection) Object.defineProperty(globalThis, "IntersectionObserver", savedIntersection); else Reflect.deleteProperty(globalThis, "IntersectionObserver");
		},
	};
	return open;
}

const q = <T extends Element = HTMLElement>(f: Fixture, selector: string) => f.document.querySelector<T & HTMLElement>(selector);
const qa = (f: Fixture, selector: string) => [...f.document.querySelectorAll<HTMLElement>(selector)];
async function click(target: HTMLElement) {
	await act(async () => { target.dispatchEvent(new window.Event("click", { bubbles: true })); });
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const settleLong = async () => { for (let i = 0; i < 12; i++) await settle(); };
const position = (f: Fixture) => q(f, "[data-testid='question-set-position']")?.textContent;
const dots = (f: Fixture) => qa(f, "[data-testid='question-set-dot']").map((dot) => dot.dataset.state);
const shownQuestion = (f: Fixture) => q(f, "[data-testid='question-dock'] [data-question-source='question']")?.textContent ?? q(f, "[data-testid='question-dock']")?.textContent ?? "";
const option = (f: Fixture, index: number) => q(f, `[data-testid='question-dock'] [data-kbdrow='${index}']`)!;
const primary = (f: Fixture) => q<HTMLButtonElement>(f, "[data-testid='question-dock'] [data-lh-primary]")!;
async function type(target: HTMLElement, text: string) {
	await act(async () => { target.textContent = text; target.dispatchEvent(new window.Event("input", { bubbles: true })); });
}
async function key(f: Fixture, target: HTMLElement, key: string) {
	const event = new window.Event("keydown", { bubbles: true, cancelable: true });
	Object.assign(event, { key });
	await act(async () => { f.controller().captureKeyDown(event as KeyboardEvent); target.dispatchEvent(event); });
}
/** The dock's button: a form submit, as the browser does on click. */
async function press(f: Fixture) {
	await act(async () => { q(f, "[data-testid='question-dock'] form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
}
const answerPosts = (f: Fixture) => f.posts.filter((post) => post.url === "/api/chat" || post.url === "/api/chats/one/dismiss").map((post) => `${post.body.input?.type}:${post.body.input?.toolCallId ?? ""}`);

it("a set arrives behind one reveal and walks question by question; nothing is sent before Submit all", async () => {
	const f = await mount(teachingSet(THREE));
	await settle();
	assert.ok(q(f, "[data-testid='teach-check-reveal']"), "a set holding a check waits behind the reveal");
	await click(q(f, "[data-testid='teach-check-reveal']")!);
	assert.equal(position(f), "1 / 3");
	assert.deepEqual(dots(f), ["empty", "empty", "empty"]);
	assert.match(shownQuestion(f), /First/);
	assert.equal(primary(f).textContent, "Next");

	await click(option(f, 0));
	await press(f);
	await settle();
	assert.equal(position(f), "2 / 3");
	assert.match(shownQuestion(f), /Which topic next/);
	assert.deepEqual(dots(f), ["answered", "empty", "empty"]);
	assert.equal(q(f, "[data-testid='teach-check-reveal']"), null, "moving inside the set never collapses it again");

	// Back: what he chose is still there.
	await click(q(f, "[data-testid='question-set-prev']")!);
	await settle();
	assert.equal(position(f), "1 / 3");
	assert.equal(option(f, 0).getAttribute("aria-checked"), "true", "his choice is kept");

	// Jump to the last one: the empty middle question holds Submit all back.
	await click(qa(f, "[data-testid='question-set-dot']")[2]!);
	await settle();
	assert.equal(position(f), "3 / 3");
	assert.equal(primary(f).textContent, "Submit all");
	await click(option(f, 1));
	assert.equal(primary(f).disabled, true, "Submit all waits for every question");
	assert.deepEqual(answerPosts(f), [], "nothing was sent while he moved around");

	// Leaving with the arrows keeps the last answer too.
	await click(q(f, "[data-testid='question-set-prev']")!);
	await settle();
	assert.deepEqual(dots(f), ["answered", "empty", "answered"]);
	await click(option(f, 0));
	await press(f);
	await settle();
	assert.equal(position(f), "3 / 3");
	assert.equal(option(f, 1).getAttribute("aria-checked"), "true");
	assert.equal(primary(f).disabled, false);

	await press(f);
	await settleLong();
	assert.deepEqual(answerPosts(f), ["answer:q1", "answer:q2", "answer:q3"], "Submit all sends every answer in call order");
	assert.equal(q(f, "[data-testid='question-set-nav']"), null, "the set closed");
	const cards = qa(f, "[data-testid='answered-card']");
	assert.equal(cards.length, 3);
	assert.deepEqual(qa(f, "[data-testid='question-set-label']").map((label) => label.textContent), ["Question 1 of 3", "Question 2 of 3", "Question 3 of 3"]);
});

it("discard in a set skips only the shown question; a set ending on a skip still asks the teacher to reply", async () => {
	const f = await mount(teachingSet([
		{ id: "q1", name: "quiz", arguments: quiz("First: which way?", { type: "predict" }) },
		{ id: "q2", name: "quiz", arguments: quiz("Second: which way?", { type: "predict" }) },
	]));
	await settle();
	assert.equal(q(f, "[data-testid='teach-check-reveal']"), null, "predictions arrive open");
	await click(option(f, 0));
	await press(f);
	await settle();
	assert.equal(position(f), "2 / 2");
	// Esc → Discard question: the shown question is skipped, nothing is sent.
	await act(async () => { window.dispatchEvent(new window.CustomEvent("lh:kbd-abort-turn")); });
	await settle();
	const discard = q(f, "[data-testid='abort-turn-confirm']");
	assert.ok(discard, "Esc offers to discard the question");
	await click(discard!);
	await settle();
	assert.equal(q(f, "[data-testid='question-set-held']")?.dataset.state, "skipped");
	assert.deepEqual(dots(f), ["answered", "skipped"]);
	assert.deepEqual(answerPosts(f), []);
	const submit = q<HTMLButtonElement>(f, "[data-testid='question-set-primary']")!;
	assert.equal(submit.textContent, "Submit all");
	await click(submit);
	await settleLong();
	assert.deepEqual(answerPosts(f), ["answer:q1", "dismiss:q2", "continue:"], "answers in order, then the teacher is asked to reply");
});

it("pausing any question of a set closes the set and takes his drafts on the others to the teacher", async () => {
	const f = await mount(teachingSet(THREE));
	await settle();
	await click(q(f, "[data-testid='teach-check-reveal']")!);
	await click(option(f, 0));
	await type(q(f, "[data-testid='thinking-field'] [data-file-path-input]")!, "the field points that way");
	await press(f);
	await settle();
	assert.equal(position(f), "2 / 3");
	const box = q(f, "[data-testid='question-ask-box'] [data-file-path-input]")!;
	await type(box, "what does topic mean here?");
	await key(f, box, "Enter");
	await settleLong();
	const aside = f.posts.find((post) => post.url === "/api/chat")!.body.input!;
	assert.equal(aside.type, "question-aside");
	assert.equal(aside.toolCallId, "q2", "the shown question is the paused one");
	assert.deepEqual(aside.siblings, { q1: { opened: true, working: "the field points that way" }, q3: { opened: true } });
});

it("a numeric question in a set is checked on Next, then locked with its result until Submit all", async () => {
	const numeric = { type: "check", nodeId: "n1", format: "numeric", question: "What is the divider output?", correctAnswer: "V = 5/3", finalAnswer: "1.67 V" };
	const f = await mount(teachingSet([
		{ id: "q1", name: "explain", arguments: numeric },
		{ id: "q2", name: "quiz", arguments: quiz("Second: which way?") },
	]), (url, body) => {
		if (url === "/api/chats/one/question-assist" && (body as { op?: string }).op === "grade") {
			return Response.json({ correct: true, final: true, feedback: "Within 1%.", model: "cheap:fixture",
				entry: { id: "qa_g", requestId: "r", toolCallId: "q1", messageId: "lesson", tool: "explain", op: "grade", at: "2026-01-01T00:00:00.000Z", model: "cheap:fixture", answer: { text: "1.7 V" }, grade: { correct: true, feedback: "Within 1%." } } });
		}
		return undefined;
	});
	await settle();
	await click(q(f, "[data-testid='teach-check-reveal']")!);
	await type(q(f, "[data-testid='numeric-answer-field'] [data-file-path-input]")!, "1.7 V");
	await press(f);
	await settleLong();
	assert.ok(f.posts.some((post) => post.url === "/api/chats/one/question-assist"), "Next ran the helper's check");
	assert.equal(position(f), "2 / 2");
	assert.deepEqual(dots(f), ["locked", "empty"]);
	await click(q(f, "[data-testid='question-set-prev']")!);
	await settle();
	const held = q(f, "[data-testid='question-set-held']")!;
	assert.equal(held.dataset.state, "locked");
	assert.ok(held.querySelector("[data-testid='answered-card']"), "the checked answer shows as its card");
	assert.deepEqual(answerPosts(f), []);
	await click(q(f, "[data-testid='question-set-primary']")!);
	await settle();
	await click(option(f, 0));
	await press(f);
	await settleLong();
	assert.deepEqual(answerPosts(f), ["answer:q1", "answer:q2"]);
});
