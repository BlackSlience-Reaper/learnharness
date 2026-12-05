/**
 * The teaching assistant in the browser: the render-failure reporter
 * (components/render-failure-report.tsx: one report per block, batched) and
 * the card (components/artifacts/assistant-check-card.tsx: what each
 * finding's status says and which buttons its severity offers). Static
 * render, no DOM.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { AssistantCheckCard } from "../components/artifacts/assistant-check-card.tsx";
import { createRenderFailureReporter } from "../components/render-failure-report.tsx";
import { assistantCheckView, type AssistantCheckView, type RenderFailure } from "../src/core/index.ts";
import type { AssistantCheck, AssistantFinding, AssistantRedo } from "../src/core/contracts/chat.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

const tikz: RenderFailure = { kind: "code-block", language: "tikz", source: "\\draw (0,0);", error: "TeX compilation failed." };
const display = { category: "render" as const, summary: "电路图没有显示。", detail: "给标签加花括号。" };
const mistake = { category: "content" as const, summary: "公式符号错了。", detail: "应为负号。" };

function card(view: AssistantCheckView) {
	const html = renderToStaticMarkup(
		<AssistantCheckCard check={view} onRedo={async () => undefined} onDismiss={async () => undefined} />,
	);
	const { document } = parseHTML(`<main>${html}</main>`);
	const text = (testid: string) => document.querySelector(`[data-testid="${testid}"]`)?.textContent ?? null;
	const has = (testid: string) => document.querySelector(`[data-testid="${testid}"]`) !== null;
	return { document, text, has };
}

describe("the render-failure reporter", () => {
	it("reports a block once however often it re-renders, and sends reports made together as one request", async () => {
		const posts: Array<{ chatId: string; failures: RenderFailure[] }> = [];
		const report = createRenderFailureReporter("chat_1", { post: async (chatId, failures) => { posts.push({ chatId, failures }); }, delayMs: 5 });
		report(tikz);
		report({ ...tikz, error: "the same block, failing again" });
		report({ kind: "math", source: "\\frac{a}{", error: "ParseError: Unexpected end of input" });
		assert.equal(posts.length, 0, "batched, not sent per failure");
		await new Promise((resolve) => setTimeout(resolve, 40));
		assert.deepEqual(posts, [{ chatId: "chat_1", failures: [tikz, { kind: "math", source: "\\frac{a}{", error: "ParseError: Unexpected end of input" }] }]);
		report(tikz);
		await new Promise((resolve) => setTimeout(resolve, 40));
		assert.equal(posts.length, 1, "already reported on this page");
	});

	it("the same source in another message is another occurrence and is reported too", async () => {
		const posts: RenderFailure[][] = [];
		const report = createRenderFailureReporter("chat_1", { post: async (_chatId, failures) => { posts.push(failures); }, delayMs: 1 });
		report({ ...tikz, messageId: "msg_a" });
		report({ ...tikz, messageId: "msg_a" });
		report({ ...tikz, messageId: "msg_b" });
		await new Promise((resolve) => setTimeout(resolve, 30));
		assert.deepEqual(posts.flat().map((failure) => failure.messageId), ["msg_a", "msg_b"]);
	});

	it("drops what the route would refuse, trims a long error, and survives a failed request", async () => {
		const posts: RenderFailure[][] = [];
		const report = createRenderFailureReporter("chat_1", { post: async (_chatId, failures) => { posts.push(failures); throw new Error("offline"); }, delayMs: 1 });
		report({ ...tikz, source: "  " });
		report({ ...tikz, source: "x".repeat(20_001) });
		report({ ...tikz, error: " " });
		report({ ...tikz, source: "\\draw (1,1);", error: "e".repeat(5000) });
		await new Promise((resolve) => setTimeout(resolve, 30));
		assert.equal(posts.length, 1);
		assert.equal(posts[0]!.length, 1);
		assert.equal(posts[0]![0]!.error.length, 2000);
	});

	it("splits more than twenty failures across requests", async () => {
		const posts: RenderFailure[][] = [];
		const report = createRenderFailureReporter("chat_1", { post: async (_chatId, failures) => { posts.push(failures); }, delayMs: 1 });
		for (let i = 0; i < 23; i++) report({ ...tikz, source: `\\draw (${i},0);` });
		await new Promise((resolve) => setTimeout(resolve, 30));
		assert.deepEqual(posts.map((batch) => batch.length), [20, 3]);
	});
});

describe("the teaching assistant's card", () => {
	const at = "2026-12-04T10:00:00.000Z";
	const record = (findings: AssistantFinding[], extra: Partial<AssistantCheck> = {}): AssistantCheck => ({ id: "ac_1", messageId: "a1", at, findings, ...extra });
	const error: AssistantFinding = { ...display, severity: "error" };
	const warning: AssistantFinding = { ...mistake, severity: "warning" };
	const tip: AssistantFinding = { category: "presentation", severity: "tip", summary: "可以配一张图。", detail: "这里画出波形更直观。" };
	const note = { id: "steer_ac_1_r_1", role: "custom", customType: "assistant-check", content: "fix", display: false, details: {}, timestamp: 1 } as never as LhMessage;
	const redo = (findings: number[], extra: Partial<AssistantRedo> = {}): AssistantRedo => ({ id: "r_1", findings, at, via: "now", steerId: "steer_ac_1_r_1", content: "fix", ...extra });
	const viewOf = (check: AssistantCheck, messages: LhMessage[] = []) => assistantCheckView(check, messages)!;
	const rows = (view: ReturnType<typeof card>) => [...view.document.querySelectorAll("[data-testid='assistant-check-finding']")];

	it("an error being redone reads Fixing… and offers nothing to click", () => {
		const view = card(viewOf(record([error], { redos: [redo([0])] })));
		assert.equal(rows(view)[0]!.getAttribute("data-severity"), "error");
		assert.equal(rows(view)[0]!.getAttribute("data-status"), "fixing");
		assert.equal(view.text("assistant-check-status"), "Fixing…");
		for (const button of ["assistant-check-redo", "assistant-check-redo-next", "assistant-check-dismiss"]) assert.equal(view.has(button), false, button);
		assert.ok(view.document.querySelector("main")!.textContent!.includes("电路图没有显示。"));
	});

	it("once the note is in the transcript the row reads done and can be dismissed", () => {
		const view = card(viewOf(record([error], { redos: [redo([0])] }), [note]));
		assert.equal(view.text("assistant-check-status"), "The teacher was asked to redo this.");
		assert.equal(view.has("assistant-check-redo"), false);
		assert.equal(view.text("assistant-check-dismiss"), "Dismiss");
	});

	it("a warning waits for the learner: Redo now or Dismiss; a tip may also ride the teacher's next turn", () => {
		const warned = card(viewOf(record([warning])));
		assert.equal(warned.has("assistant-check-status"), false, "nothing done yet: no status line");
		assert.equal(warned.text("assistant-check-redo"), "Redo now");
		assert.equal(warned.has("assistant-check-redo-next"), false);
		assert.equal(warned.text("assistant-check-dismiss"), "Dismiss");
		const tipped = card(viewOf(record([tip])));
		assert.equal(tipped.text("assistant-check-redo"), "Redo now");
		assert.equal(tipped.text("assistant-check-redo-next"), "Redo next turn");
		// Waiting for the next turn, the tip can still be redone now.
		const waiting = card(viewOf(record([tip], { redos: [redo([0], { via: "next-turn" })] })));
		assert.equal(waiting.text("assistant-check-status"), "Will be fixed in the teacher's next turn.");
		assert.equal(waiting.text("assistant-check-redo"), "Redo now");
		assert.equal(waiting.has("assistant-check-redo-next"), false);
	});

	it("rows are most severe first; a dismissed finding is left out, and a card with nothing left is not shown", () => {
		assert.deepEqual(rows(card(viewOf(record([tip, warning, error])))).map((row) => row.getAttribute("data-severity")), ["error", "warning", "tip"]);
		const view = viewOf(record([tip, { ...warning, dismissedAt: at }, error]));
		assert.deepEqual(view.findings.map((finding) => [finding.index, finding.severity]), [[2, "error"], [0, "tip"]], "a row keeps its index in the check");
		assert.equal(assistantCheckView(record([{ ...warning, dismissedAt: at }]), []), null);
		assert.equal(assistantCheckView(record([warning], { dismissedAt: at }), []), null, "an old check dismissed whole");
	});

	it("errors not redone automatically say why under the card", () => {
		assert.equal(card(viewOf(record([error], { manual: "background-off" }))).text("assistant-check-manual"), "Automatic fixes are off for this connection.");
		assert.equal(card(viewOf(record([error], { manual: "limit" }))).text("assistant-check-manual"), "Still not displaying after 2 automatic attempts.", "an old check stopped by the limit");
		assert.equal(card(viewOf(record([warning], { manual: "background-off" }))).has("assistant-check-manual"), false, "only errors are redone automatically");
	});

	it("a correction made in place reads corrected with the original on request; one that changed nothing keeps Redo and gives the teacher's reason", () => {
		const edits = [{ messageId: "a1", original: "旧", replacement: "新" }];
		const corrected = card(viewOf(record([warning], { redos: [redo([0], { via: "correction", correction: { state: "done", edits } })] })));
		assert.equal(corrected.text("assistant-check-status"), "Corrected in place.Show original");
		assert.equal(corrected.has("assistant-check-redo"), false);
		const unchanged = card(viewOf(record([warning], { redos: [redo([0], { via: "correction", correction: { state: "unchanged", reason: "公式本来就对。" } })] })));
		assert.equal(unchanged.text("assistant-check-reason"), "公式本来就对。");
		assert.ok(unchanged.text("assistant-check-status")!.startsWith("The teacher checked and changed nothing."));
		assert.equal(unchanged.text("assistant-check-redo"), "Redo now");
		const running = card(viewOf(record([warning], { redos: [redo([0], { via: "correction", correction: { state: "running" } })] })));
		assert.equal(running.text("assistant-check-status"), "Fixing…");
		assert.equal(running.has("assistant-check-dismiss"), false);
	});

	it("the learner's own comment on a figure is labelled as theirs", () => {
		const comment: AssistantFinding = { category: "comment", severity: "error", summary: "把电阻画成竖的。", detail: "图的左上角" };
		const view = card(viewOf(record([comment], { origin: "learner", redos: [redo([0])] })));
		assert.ok(rows(view)[0]!.textContent!.startsWith("Your commentFigure"));
		assert.equal(view.text("assistant-check-status"), "Fixing…");
	});
});
