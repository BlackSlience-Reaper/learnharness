import type { Api, Message, Model, TranscriptContext } from "@earendil-works/pi-ai";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";

/** Compare model-visible history, not app IDs, timestamps, usage, or Pi's added thinkingLevel. */
export function conversationForReuse(messages: Message[]): unknown[] {
	return messages.flatMap((message): unknown[] => {
		switch (message.role) {
			case "system": return [];
			case "user": return [{ role: message.role, content: message.content }];
			case "assistant": return [{ role: message.role, content: message.content }];
			case "toolResult": return [{
				role: message.role,
				toolCallId: message.toolCallId,
				toolName: message.toolName,
				content: message.content,
				isError: message.isError,
			}];
		}
	});
}

const REPLAY_ENDS_PER_SESSION = 4;
const REPLAY_ENDS_SESSIONS = 200;

/** Where each session's recent replays ended, as replay lengths (transcript.ts replayLength).
 *  A fresh process replays the whole conversation as text; cutting that text where an earlier
 *  replay ended lets the new request read the prompt cache the earlier one wrote. Several ends
 *  are kept because a replay whose request failed wrote nothing. Memory only: after a restart
 *  the first replay of a session is written in full once more. */
export interface ReplayEnds {
	of(sessionId: string | undefined): readonly number[];
	remember(sessionId: string | undefined, length: number): void;
}

export function createReplayEnds(): ReplayEnds {
	const ends = new Map<string, number[]>();
	return {
		of: (sessionId) => (sessionId ? ends.get(sessionId) : undefined) ?? [],
		remember(sessionId, length) {
			if (!sessionId) return;
			const kept = [...(ends.get(sessionId) ?? []).filter((end) => end !== length), length].slice(-REPLAY_ENDS_PER_SESSION);
			// Re-inserting moves the session to the end: the map drops the longest-idle one first.
			ends.delete(sessionId);
			ends.set(sessionId, kept);
			if (ends.size > REPLAY_ENDS_SESSIONS) ends.delete(ends.keys().next().value!);
		},
	};
}

export function configurationForReuse(model: Model<Api>, context: TranscriptContext, effort: string, fastMode = false): unknown {
	const systemPrompt = getCurrentSystemPrompt(context.messages);
	const tools = getCurrentTools(context.messages);
	// The wire is JSON: TypeBox's schema symbols are not CLI configuration.
	// Fast mode is a launch flag, so toggling it must start a new process.
	return JSON.parse(JSON.stringify({ model, effort, fastMode, systemPrompt, tools })) as unknown;
}
