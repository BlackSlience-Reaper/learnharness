import type { ImageContent, Message, TextContent, Tool } from "@earendil-works/pi-ai";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";

export type ClaudeContentBlock =
	| { type: "text"; text: string }
	| { type: "image"; source: { type: "base64"; media_type: string; data: string } };

export type ClaudeInput = {
	systemPrompt: string;
	tools: Tool[];
	userContent: ClaudeContentBlock[];
};

type ReplayPart = string | ImageContent;

function toImageBlock(image: ImageContent): ClaudeContentBlock {
	return { type: "image", source: { type: "base64", media_type: image.mimeType, data: image.data } };
}

function getLabelledParts(label: string, content: string | (TextContent | ImageContent)[]): ReplayPart[] {
	if (typeof content === "string") return [`${label}\n${content}`];

	const text = content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
	const images = content.filter((block) => block.type === "image");

	return [text ? `${label}\n${text}` : label, ...images];
}

function getReplayParts(message: Message): ReplayPart[] {
	switch (message.role) {
		case "system":
			return [];

		case "user":
			return getLabelledParts("[user]", message.content);

		case "assistant":
			return message.content.flatMap((block) => {
				if (block.type === "text") return [`[assistant]\n${block.text}`];
				if (block.type === "toolCall") return [`[tool call ${block.name}] ${JSON.stringify(block.arguments)}`];
				return [];
			});

		case "toolResult": {
			const label = message.isError ? `[tool result ${message.toolName} error]` : `[tool result ${message.toolName}]`;
			return getLabelledParts(label, message.content);
		}
	}
}

/** The replay as content blocks: text runs joined by blank lines, images between them.
 *  `cuts` are message counts: a text run is also divided before the message at each count, and
 *  the block after the division starts with the blank line the run would have had there, so the
 *  blocks read together are the same text with or without cuts. A prompt-cache read needs the
 *  earlier request's end to be a block boundary of the new one (how the same text is divided
 *  into blocks does not matter), so a cut where an earlier replay ended lets this replay read
 *  what that one wrote. */
function toContentBlocks(conversation: Message[], cuts: readonly number[]): ClaudeContentBlock[] {
	const blocks: ClaudeContentBlock[] = [];
	const cutBefore = new Set(cuts);
	let pendingText: string[] = [];
	/** The pending text continues a run that a cut divided. */
	let continuesRun = false;

	const flushText = () => {
		if (pendingText.length === 0) return false;
		blocks.push({ type: "text", text: `${continuesRun ? "\n\n" : ""}${pendingText.join("\n\n")}` });
		pendingText = [];
		return true;
	};

	for (const [index, message] of conversation.entries()) {
		if (cutBefore.has(index) && flushText()) continuesRun = true;
		for (const part of getReplayParts(message)) {
			if (typeof part === "string") {
				pendingText.push(part);
			} else {
				flushText();
				continuesRun = false;
				blocks.push(toImageBlock(part));
			}
		}
	}

	flushText();

	return blocks;
}

function toUnlabelledBlocks(content: string | (TextContent | ImageContent)[]): ClaudeContentBlock[] {
	if (typeof content === "string") return [{ type: "text", text: content }];

	return content.map((block) => (block.type === "text" ? { type: "text", text: block.text } : toImageBlock(block)));
}

function toUserContent(conversation: Message[], cuts: readonly number[]): ClaudeContentBlock[] {
	const [first] = conversation;
	if (conversation.length === 1 && first?.role === "user") return toUnlabelledBlocks(first.content);

	return toContentBlocks(conversation, cuts);
}

/** How many messages a replay of `messages` carries: what `cuts` counts in. */
export function replayLength(messages: Message[]): number {
	return messages.filter((message) => message.role !== "system").length;
}

/** `cuts`: the replay lengths of this conversation's earlier replays (see toContentBlocks). */
export function toClaudeInput(messages: Message[], cuts: readonly number[] = []): ClaudeInput {
	const conversation = messages.filter((message) => message.role !== "system");

	return {
		systemPrompt: getCurrentSystemPrompt(messages),
		tools: getCurrentTools(messages),
		userContent: toUserContent(conversation, cuts),
	};
}

export function toStreamJsonLine(content: ClaudeContentBlock[]): string {
	return JSON.stringify({ type: "user", message: { role: "user", content } });
}
