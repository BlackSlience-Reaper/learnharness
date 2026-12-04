/**
 * The list summary's status flags behind the sidebar dot (2026-12-04):
 * failed (red), pendingPlan and pendingPluginQuestion (yellow, next to the
 * older pendingQuestion / pendingProblem). All three derive from the saved
 * record at list time and are never persisted. Isolated LH_DATA_DIR, set
 * before any config-loading import (the chat-kind test's discipline).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-session-status-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { chatStore } = await import("../src/store/chats.ts");
const { newUserMessage } = await import("../src/core/native-messages.ts");

type LhMessage = import("../src/core/native-messages.ts").LhMessage;
type PluginQuestionSnapshot = import("../src/core/index.ts").PluginQuestionSnapshot;

after(() => {
	fs.rmSync(TMP_DATA, { recursive: true, force: true });
});

const USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

function assistant(id: string, content: unknown[], stopReason: string, extra: Record<string, unknown> = {}): LhMessage {
	return { id, role: "assistant", content, api: "faux", provider: "test", model: "test-model", usage: USAGE, stopReason, timestamp: 1, ...extra } as LhMessage;
}

/** A concluded probe: the record is in the plan phase. */
function probed(): LhMessage[] {
	return [
		newUserMessage("teach me"),
		assistant("a_done", [{ type: "toolCall", id: "call_done", name: "probe_done", arguments: {} }], "toolUse"),
		{ id: "r_done", role: "toolResult", toolCallId: "call_done", toolName: "probe_done", content: [{ type: "text", text: "ok" }], details: { ok: true }, isError: false, timestamp: 2 } as LhMessage,
	];
}

const presented = () => assistant("a_plan", [{ type: "text", text: "Here is the plan." }], "stop");
const TREE = { nodes: [{ id: "n1", title: "N" }], edges: [], version: 1 };

function summaryOf(id: string) {
	const listed = chatStore.listChats().find((c) => c.id === id);
	assert.ok(listed, "the session is listed");
	return listed;
}

describe("session status flags in the list summary", () => {
	it("a new session carries none of them", () => {
		const chat = chatStore.createChat("fresh");
		const listed = summaryOf(chat.id);
		assert.equal(listed.failed, false);
		assert.equal(listed.pendingPlan, false);
		assert.equal(listed.pendingPluginQuestion, false);
	});

	it("failed: the record ends in a failed response, until new input succeeds", () => {
		const chat = chatStore.createChat("failing");
		const failure = assistant("a_err", [], "error", { errorMessage: "boom" });
		chatStore.saveMessages(chat.id, [newUserMessage("go"), failure]);
		assert.equal(summaryOf(chat.id).failed, true);

		chatStore.saveMessages(chat.id, [newUserMessage("go"), failure, newUserMessage("again"), assistant("a_ok", [{ type: "text", text: "fine" }], "stop")]);
		assert.equal(summaryOf(chat.id).failed, false);
		assert.equal("failed" in chatStore.getChat(chat.id)!, false, "derived, never persisted");
	});

	it("an aborted response is not a failure", () => {
		const chat = chatStore.createChat("stopped");
		chatStore.saveMessages(chat.id, [newUserMessage("go"), assistant("a_abort", [], "aborted")]);
		assert.equal(summaryOf(chat.id).failed, false);
	});

	it("pendingPlan: plan phase, a plan exists, and the teacher spoke last", () => {
		const chat = chatStore.createChat("planning");
		chatStore.saveMessages(chat.id, [...probed(), presented()]);
		assert.equal(summaryOf(chat.id).phase, "plan");
		assert.equal(summaryOf(chat.id).pendingPlan, false, "no plan tree yet");

		chatStore.saveTree(chat.id, TREE);
		assert.equal(summaryOf(chat.id).pendingPlan, true);

		chatStore.saveMessages(chat.id, [...probed(), presented(), newUserMessage("计划可以，开始吧。")]);
		assert.equal(summaryOf(chat.id).pendingPlan, false, "the learner answered");
	});

	it("pendingPlan stays off outside the plan phase and on practice sessions", () => {
		const probing = chatStore.createChat("probing");
		chatStore.saveMessages(probing.id, [newUserMessage("teach me"), presented()]);
		chatStore.saveTree(probing.id, TREE);
		assert.equal(summaryOf(probing.id).pendingPlan, false, "still probing");

		const practice = chatStore.createChat("practice", "practice");
		chatStore.saveMessages(practice.id, [...probed(), presented()]);
		chatStore.saveTree(practice.id, TREE);
		assert.equal(summaryOf(practice.id).pendingPlan, false);
	});

	it("pendingPluginQuestion: an answerable plugin question", () => {
		const snapshot: PluginQuestionSnapshot = { protocolVersion: 1, pluginId: "fixture", typeId: "code", label: "Code", variant: "probe", questionId: "q1", contractVersion: 1, occurrence: { messageId: "a", contentIndex: 0, toolCallId: "call", toolName: "code" }, input: { question: "Question", payload: {} }, questionSchema: { type: "object" }, answerSchema: { type: "string" }, showThinking: false, requiresAnswerRefinement: false };
		const chat = chatStore.createChat("plugin question");
		chatStore.saveMessages(chat.id, [
			newUserMessage("start"),
			assistant("a", [{ type: "toolCall", id: "call", name: "code", arguments: snapshot.input }], "toolUse", { lhQuestions: { "0": snapshot } }),
		]);
		assert.equal(summaryOf(chat.id).pendingPluginQuestion, true);

		const plain = chatStore.createChat("no plugin question");
		chatStore.saveMessages(plain.id, [newUserMessage("start")]);
		assert.equal(summaryOf(plain.id).pendingPluginQuestion, false);
	});
});
