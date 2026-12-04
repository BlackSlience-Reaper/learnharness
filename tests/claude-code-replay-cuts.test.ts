/**
 * Replay cuts on the Claude Code route (src/agent/claude-code/transcript.ts,
 * reuse-context.ts): a fresh CLI process gets the whole conversation as text.
 * The provider's prompt cache reads an earlier request's prefix only when
 * that request's end is a block boundary of the new one, so the replay is
 * divided where earlier replays of the session ended. The text itself must
 * not change.
 */
import assert from "node:assert/strict";
import test from "node:test";

import type { AssistantMessage, Message, ToolResultMessage, UserMessage } from "@earendil-works/pi-ai";

import { createReplayEnds } from "../src/agent/claude-code/reuse-context.ts";
import { replayLength, toClaudeInput, type ClaudeContentBlock } from "../src/agent/claude-code/transcript.ts";

const user = (content: UserMessage["content"]): UserMessage => ({ role: "user", content, timestamp: 0 });
const assistant = (content: AssistantMessage["content"]): AssistantMessage => ({
	role: "assistant", content, api: "claude-code-cli", provider: "claude-code", model: "opus",
	usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	stopReason: "stop", timestamp: 0,
});
const toolResult = (toolName: string, content: ToolResultMessage["content"]): ToolResultMessage =>
	({ role: "toolResult", toolCallId: `${toolName}-1`, toolName, content, isError: false, timestamp: 0 });
const image = { type: "image" as const, mimeType: "image/png", data: "AAAA" };

const textOf = (blocks: ClaudeContentBlock[]) => blocks.map((block) => (block.type === "text" ? block.text : "<image>")).join("");

const conversation: Message[] = [
	user("what is a socket?"),
	assistant([{ type: "text", text: "An endpoint." }, { type: "toolCall", id: "c1", name: "quiz", arguments: { q: "TCP or UDP?" } }]),
	toolResult("quiz", [{ type: "text", text: "TCP" }]),
	user("note: the reader finished"),
	assistant([{ type: "text", text: "Right." }]),
	user("and a port?"),
];

test("a cut divides the text where an earlier replay ended, and the text read together is unchanged", () => {
	const whole = toClaudeInput(conversation).userContent;
	assert.equal(whole.length, 1);
	const earlier = toClaudeInput(conversation.slice(0, 4)).userContent;
	const cut = toClaudeInput(conversation, [4]).userContent;
	assert.equal(cut.length, 2);
	assert.deepEqual(cut[0], earlier[0], "the first block is exactly what the earlier replay sent");
	assert.equal(cut[1]!.type === "text" && cut[1]!.text.startsWith("\n\n[assistant]\nRight."), true, "the second block keeps the blank line the run had there");
	assert.equal(textOf(cut), textOf(whole));
});

test("several cuts: each earlier replay's whole text is a prefix that ends on a block boundary", () => {
	const cuts = [3, 4, 5];
	const blocks = toClaudeInput(conversation, cuts).userContent;
	assert.equal(blocks.length, 4);
	assert.equal(textOf(blocks), textOf(toClaudeInput(conversation).userContent));
	for (const count of cuts) {
		const earlier = textOf(toClaudeInput(conversation.slice(0, count)).userContent);
		const boundaries = blocks.map((_, index) => textOf(blocks.slice(0, index + 1)));
		assert.ok(boundaries.includes(earlier), `the replay of ${count} messages ends on a boundary`);
	}
});

test("cuts that divide nothing are ignored: out of range, at the start, repeated, or where a message added no text", () => {
	const whole = toClaudeInput(conversation).userContent;
	assert.deepEqual(toClaudeInput(conversation, [0, 6, 99, -1]).userContent, whole);
	assert.deepEqual(toClaudeInput(conversation, [4, 4]).userContent, toClaudeInput(conversation, [4]).userContent);
	// A message with no replay text (thinking only) between two cuts: one division, not an empty block.
	const silent: Message[] = [user("a"), assistant([{ type: "thinking", thinking: "hm" }]), assistant([{ type: "text", text: "b" }]), user("c")];
	const blocks = toClaudeInput(silent, [1, 2]).userContent;
	assert.deepEqual(blocks, [{ type: "text", text: "[user]\na" }, { type: "text", text: "\n\n[assistant]\nb\n\n[user]\nc" }]);
});

test("images still divide the text; a cut next to an image adds no blank line of its own", () => {
	const withImage: Message[] = [
		user([{ type: "text", text: "look" }, image]),
		assistant([{ type: "text", text: "I see it." }]),
		user("more"),
		assistant([{ type: "text", text: "Sure." }]),
		user("thanks"),
	];
	const whole = toClaudeInput(withImage).userContent;
	assert.deepEqual(whole.map((block) => block.type), ["text", "image", "text"]);
	// Right after the image there is no pending text: nothing to divide, no separator added.
	assert.deepEqual(toClaudeInput(withImage, [1]).userContent, whole);
	const cut = toClaudeInput(withImage, [3]).userContent;
	assert.deepEqual(cut.map((block) => block.type), ["text", "image", "text", "text"]);
	assert.deepEqual(cut.slice(0, 3), toClaudeInput(withImage.slice(0, 3)).userContent);
	assert.equal(textOf(cut), textOf(whole));
});

test("a lone first message stays unlabelled and uncut; system messages do not count toward a replay's length", () => {
	assert.deepEqual(toClaudeInput([user("hi")], [1]).userContent, [{ type: "text", text: "hi" }]);
	const withSystem: Message[] = [{ role: "system", content: "p", timestamp: 0 }, ...conversation.slice(0, 4), { role: "system", content: "later", timestamp: 0 }, ...conversation.slice(4)];
	assert.equal(replayLength(withSystem), 6);
	assert.deepEqual(toClaudeInput(withSystem, [4]).userContent, toClaudeInput(conversation, [4]).userContent);
});

test("replay ends are kept per session: the latest four, no duplicates, nothing without a session id", () => {
	const ends = createReplayEnds();
	assert.deepEqual(ends.of("a"), []);
	assert.deepEqual(ends.of(undefined), []);
	ends.remember(undefined, 3);
	for (const length of [3, 5, 5, 8, 3, 11, 14]) ends.remember("a", length);
	assert.deepEqual(ends.of("a"), [8, 3, 11, 14]);
	ends.remember("b", 2);
	assert.deepEqual(ends.of("b"), [2]);
	assert.deepEqual(ends.of("a"), [8, 3, 11, 14], "sessions do not share ends");
});

test("the session that has been idle longest is forgotten first once many sessions are tracked", () => {
	const ends = createReplayEnds();
	for (let i = 0; i < 200; i++) ends.remember(`s${i}`, i + 1);
	ends.remember("s0", 500); // s0 is used again: s1 is now the oldest
	ends.remember("new", 1);
	assert.deepEqual(ends.of("s1"), []);
	assert.deepEqual(ends.of("s0"), [1, 500]);
	assert.deepEqual(ends.of("s199"), [200]);
});
