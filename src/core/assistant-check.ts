/**
 * THE TEACHING ASSISTANT'S CHECK, the pure half: what one teacher turn
 * showed the learner, which reported render failures belong to it, what the
 * assistant model is given to read, the note that goes back to the teacher,
 * and where a check's card sits in the transcript.
 *
 * The assistant runs after a prober, teacher or practice turn settles
 * (server/assistant-check.ts). Rendering happens only in the browser, so a
 * failed diagram or formula reaches the server as a RenderFailure the client
 * posts; it is matched to a turn by its source text.
 *
 * Client-safe: no node imports. Not part of the core barrel.
 */

import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import type { AssistantCheck, AssistantCorrectionEdit, AssistantFinding, AssistantRedo, AssistantSeverity, ChatKind } from "./contracts/chat.ts";
import { citationsToReadableText } from "./citations.ts";
import { memoryTokens } from "./memory.ts";
import { QUESTION_TOOLS } from "./pending.ts";
import { parseQuestionInput } from "./tool-parts.ts";
import {
	failedOutputCallIds,
	nativeInputCause,
	recapTextBlocks,
	sendToUserText,
	SEND_TO_USER_TOOL,
	type LhMarkerMessage,
	type LhMessage,
} from "./native-messages.ts";
import type { LhViewMessage } from "./view.ts";

// ─── render failures ─────────────────────────────────────────────────────────

/** One block the learner's app could not render. `code-block`: a plugin code
 *  block (tikz, smiles, abc). `mermaid`: the built-in diagram. `math`: a
 *  KaTeX formula. */
export interface RenderFailure {
	kind: "code-block" | "mermaid" | "math";
	/** The fence language of a code block. */
	language?: string;
	/** The block's source as the teacher wrote it. */
	source: string;
	/** The error the learner was shown. */
	error: string;
	/** The message the block is in, as the reporting view knows it. A hint
	 *  only: a view still streaming has not learned the saved id yet. */
	messageId?: string;
}

export const RENDER_FAILURE_KINDS = ["code-block", "mermaid", "math"] as const;
/** What one report may carry; anything larger is refused by the route. */
export const RENDER_FAILURE_MAX_PER_REPORT = 20;
export const RENDER_FAILURE_MAX_SOURCE_CHARS = 20_000;
export const RENDER_FAILURE_MAX_ERROR_CHARS = 2_000;
export const RENDER_FAILURE_MAX_LANGUAGE_CHARS = 40;
export const RENDER_FAILURE_MAX_MESSAGE_ID_CHARS = 200;

/** Whitespace differs between what the model wrote and what the renderer
 *  was handed (trailing newlines, re-indented fences): compare without it. */
function squash(text: string): string {
	return text.replace(/\s+/g, "");
}

/** A stable fingerprint of the failing block (not of the error text: the
 *  same block failing again is the same failure). FNV-1a, client-safe. */
export function renderFailureKey(failure: Pick<RenderFailure, "kind" | "language" | "source">): string {
	const text = squash(failure.source);
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return `${failure.kind}:${failure.language ?? ""}:${text.length}:${(hash >>> 0).toString(16)}`;
}

/** A report body's `failures`, validated. Null when the shape is wrong. */
export function parseRenderFailures(value: unknown): RenderFailure[] | null {
	if (!Array.isArray(value) || value.length === 0 || value.length > RENDER_FAILURE_MAX_PER_REPORT) return null;
	const out: RenderFailure[] = [];
	for (const item of value) {
		if (!item || typeof item !== "object") return null;
		const { kind, language, source, error, messageId } = item as Record<string, unknown>;
		if (typeof kind !== "string" || !(RENDER_FAILURE_KINDS as readonly string[]).includes(kind)) return null;
		if (typeof source !== "string" || !source.trim() || source.length > RENDER_FAILURE_MAX_SOURCE_CHARS) return null;
		if (typeof error !== "string" || !error.trim() || error.length > RENDER_FAILURE_MAX_ERROR_CHARS) return null;
		if (language !== undefined && (typeof language !== "string" || language.length > RENDER_FAILURE_MAX_LANGUAGE_CHARS || !/^[\w+#.-]*$/.test(language))) return null;
		if (messageId !== undefined && (typeof messageId !== "string" || messageId.length > RENDER_FAILURE_MAX_MESSAGE_ID_CHARS)) return null;
		out.push({ kind: kind as RenderFailure["kind"], ...(language ? { language } : {}), source, error, ...(messageId ? { messageId } : {}) });
	}
	return out;
}

// ─── what a turn showed the learner ──────────────────────────────────────────

function stringsIn(value: unknown, out: string[]): void {
	if (typeof value === "string") out.push(value);
	else if (Array.isArray(value)) for (const item of value) stringsIn(item, out);
	else if (value && typeof value === "object") for (const item of Object.values(value)) stringsIn(item, out);
}

/** The teacher's text the learner's app renders from these messages: prose,
 *  send_to_user messages, and every string in a tool call's arguments (a
 *  question's text and options are rendered too). Failed output calls and
 *  recaps folded into thinking are not shown, so they are left out. */
export function learnerVisibleTexts(messages: readonly LhMessage[]): string[] {
	const failed = failedOutputCallIds(messages);
	const recap = recapTextBlocks(messages, failed);
	const out: string[] = [];
	for (const message of messages) {
		if (message.role !== "assistant") continue;
		if (message.stopReason === "error" || message.stopReason === "aborted") continue;
		const recapIndexes = recap.get(message.id);
		for (const [index, block] of message.content.entries()) {
			if (block.type === "text") {
				if (!recapIndexes?.has(index) && block.text.trim()) out.push(block.text);
			} else if (block.type === "toolCall") {
				if (failed.has(block.id)) continue;
				if (block.name === SEND_TO_USER_TOOL) {
					const prose = sendToUserText(block);
					if (prose) out.push(prose);
				} else stringsIn(block.arguments, out);
			}
		}
	}
	return out;
}

/** Whether these messages put anything in front of the learner. */
export function hasLearnerVisibleOutput(messages: readonly LhMessage[]): boolean {
	return learnerVisibleTexts(messages).some((text) => text.trim().length > 0);
}

/** The reported failures whose source is in what these messages showed. */
export function matchRenderFailures<T extends Pick<RenderFailure, "source">>(failures: readonly T[], messages: readonly LhMessage[]): T[] {
	if (failures.length === 0) return [];
	const corpus = learnerVisibleTexts(messages).map(squash);
	return failures.filter((failure) => {
		const needle = squash(failure.source);
		return needle.length > 0 && corpus.some((text) => text.includes(needle));
	});
}

/** One reported failure placed in the record: the message whose output
 *  holds the block, and the key that names this occurrence. The same block
 *  reported again (a reload) lands on the same occurrence; the same source
 *  written again in a later message is a new one. */
export interface LocatedRenderFailure {
	failure: RenderFailure;
	messageId: string;
	/** `<fingerprint>@<messageId>`: what a check records as handled. */
	key: string;
}

/** Place reported failures in `messages` (in record order). The report's
 *  own `messageId` wins when that message really shows the block; otherwise
 *  the latest message that shows it. A failure no message shows is dropped,
 *  and two reports of one occurrence collapse into one. */
export function locateRenderFailures(failures: readonly RenderFailure[], messages: readonly LhMessage[]): LocatedRenderFailure[] {
	if (failures.length === 0) return [];
	const shown = messages.filter((message) => message.role === "assistant").map((message) => ({ id: message.id, texts: learnerVisibleTexts([message]).map(squash) }));
	const out = new Map<string, LocatedRenderFailure>();
	for (const failure of failures) {
		const needle = squash(failure.source);
		if (!needle) continue;
		const holders = shown.filter((message) => message.texts.some((text) => text.includes(needle)));
		const holder = holders.find((message) => message.id === failure.messageId) ?? holders[holders.length - 1];
		if (!holder) continue;
		const key = `${renderFailureKey(failure)}@${holder.id}`;
		if (!out.has(key)) out.set(key, { failure, messageId: holder.id, key });
	}
	return [...out.values()];
}

/** A turn that ended in a provider error or an abort is not checked. */
export function turnEndedBadly(turn: readonly LhMessage[]): boolean {
	const assistants = turn.filter((message): message is LhMessage & AssistantMessage => message.role === "assistant");
	const last = assistants[assistants.length - 1];
	return !last || last.stopReason === "error" || last.stopReason === "aborted";
}

/** The last assistant message of a turn: where its card shows and what its
 *  usage entry points at. Null when the turn has none. */
export function checkAnchorOf(turn: readonly LhMessage[]): string | null {
	for (let i = turn.length - 1; i >= 0; i--) if (turn[i]!.role === "assistant") return turn[i]!.id;
	return null;
}

/** Index of the learner's last input (a message, an answer, a practice
 *  submission), or -1. Automatic markers and tool traffic are not input. */
function lastLearnerIndex(messages: readonly LhMessage[]): number {
	for (let i = messages.length - 1; i >= 0; i--) {
		if (nativeInputCause(messages[i] as never, messages.slice(0, i) as never) === "learner") return i;
	}
	return -1;
}

/** Everything the agent has produced since the learner last spoke. A render
 *  failure reported late is acted on only when it is in here. */
export function messagesSinceLearner(messages: readonly LhMessage[]): LhMessage[] {
	return messages.slice(lastLearnerIndex(messages) + 1);
}

/** Before severities: automatic repairs in a row before the assistant
 *  stopped asking the teacher. Errors now have no limit (owner, 2026-12-05);
 *  old checks stopped by it still say so on their card. */
export const ASSISTANT_REPAIR_LIMIT = 2;

// ─── the assistant model's input ─────────────────────────────────────────────

/** The earlier conversation is context only: about this many tokens of its end. */
export const ASSISTANT_CONTEXT_BUDGET_TOKENS = 8000;
const EARLIER_TOOL_ARGS_MAX_CHARS = 1000;
const TURN_TOOL_ARGS_MAX_CHARS = 6000;
const TURN_TOOL_RESULT_MAX_CHARS = 2000;
const EARLIER_RESULT_MAX_CHARS = 600;
const OMITTED_LINE = "[… earlier conversation omitted …]";

function clip(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

function json(value: unknown, max: number): string {
	let text: string;
	try { text = JSON.stringify(value) ?? ""; } catch { text = ""; }
	return clip(text, max);
}

function textOf(content: unknown): string {
	if (typeof content === "string") return citationsToReadableText(content);
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content as Array<string | { type?: string; text?: unknown }>) {
		if (typeof block === "string") parts.push(citationsToReadableText(block));
		else if (block?.type === "text" && typeof block.text === "string") parts.push(citationsToReadableText(block.text));
	}
	return parts.join("\n");
}

/** One message as a labeled block, or null when it adds nothing. `checked`
 *  messages keep their tool results and long arguments; earlier ones are context. */
function segment(message: LhMessage, checked: boolean, failed: ReadonlySet<string>, recap: ReadonlySet<number> | undefined): string | null {
	if (message.role === "user") {
		const text = textOf(message.content).trim();
		return text ? `[LEARNER] ${text}` : null;
	}
	if (message.role === "custom") {
		const marker = message as LhMarkerMessage;
		if (marker.customType === "practice-thinking" || marker.customType === "plugin-problem-submission") {
			const text = textOf(marker.content).trim();
			return text ? `[LEARNER] ${text}` : null;
		}
		if (marker.customType === "subagent-steer" || marker.customType === "subagent-abort" || marker.customType === "assistant-check") {
			return marker.content.trim() ? `[SYSTEM NOTE TO THE TEACHER] ${clip(marker.content.trim(), checked ? TURN_TOOL_RESULT_MAX_CHARS : EARLIER_RESULT_MAX_CHARS)}` : null;
		}
		return null;
	}
	if (message.role === "toolResult") {
		const result = message as ToolResultMessage;
		const text = textOf(result.content).trim();
		if (!text) return null;
		return `(result of ${result.toolName}${result.isError ? ", an error" : ""}: ${clip(text, checked ? TURN_TOOL_RESULT_MAX_CHARS : EARLIER_RESULT_MAX_CHARS)})`;
	}
	if (message.role === "assistant") {
		if (message.stopReason === "error" || message.stopReason === "aborted") return null;
		const blocks: string[] = [];
		for (const [index, block] of message.content.entries()) {
			if (block.type === "text") {
				if (!recap?.has(index) && block.text.trim()) blocks.push(block.text.trim());
			} else if (block.type === "toolCall") {
				if (failed.has(block.id)) continue;
				if (block.name === SEND_TO_USER_TOOL) {
					const prose = sendToUserText(block);
					if (prose) blocks.push(prose.trim());
				} else {
					const args = json(block.arguments, checked ? TURN_TOOL_ARGS_MAX_CHARS : EARLIER_TOOL_ARGS_MAX_CHARS);
					blocks.push(args && args !== "{}" ? `(tool call ${block.name}: ${args})` : `(tool call ${block.name})`);
				}
			}
			// thinking is the teacher's private scratch
		}
		return blocks.length > 0 ? `[TEACHER] ${blocks.join("\n")}` : null;
	}
	return null;
}

/** The longest suffix of `text` that fits `tokens`. */
function clipEndToTokens(text: string, tokens: number): string {
	let low = 0;
	let high = text.length;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		if (memoryTokens(text.slice(text.length - mid)) <= tokens) low = mid; else high = mid - 1;
	}
	return text.slice(text.length - low);
}

/** The session as the assistant reads it: the checked turn whole, and the
 *  end of what came before it within `budgetTokens`. */
export function serializeForAssistant(
	messages: readonly LhMessage[],
	checkedIds: ReadonlySet<string>,
	opts: { budgetTokens?: number } = {},
): { earlier: string; turn: string } {
	const budget = opts.budgetTokens ?? ASSISTANT_CONTEXT_BUDGET_TOKENS;
	const failed = failedOutputCallIds(messages);
	const recap = recapTextBlocks(messages, failed);
	const first = messages.findIndex((message) => checkedIds.has(message.id));
	const before: string[] = [];
	const turn: string[] = [];
	for (const [index, message] of messages.entries()) {
		const checked = checkedIds.has(message.id);
		if (!checked && first !== -1 && index > first) continue; // later than the checked turn
		const text = segment(message, checked, failed, recap.get(message.id));
		if (text) (checked ? turn : before).push(text);
	}
	const kept: string[] = [];
	let used = 0;
	let cut = false;
	for (let i = before.length - 1; i >= 0; i--) {
		const tokens = memoryTokens(before[i]!);
		if (used + tokens <= budget) { kept.unshift(before[i]!); used += tokens; continue; }
		const room = budget - used;
		if (room > 0) kept.unshift(`…${clipEndToTokens(before[i]!, room)}`);
		cut = true;
		break;
	}
	return { earlier: [...(cut ? [OMITTED_LINE] : []), ...kept].join("\n\n"), turn: turn.join("\n\n") };
}

const KIND_LINE: Record<ChatKind, string> = {
	teach: "teaching session",
	practice: "practice session",
	intake: "interview about the learner's background and goals",
};

function failureLabel(failure: RenderFailure): string {
	if (failure.kind === "math") return "A formula";
	if (failure.kind === "mermaid") return "The `mermaid` diagram";
	return failure.language ? `The \`${failure.language}\` block` : "A code block";
}

function indent(text: string): string {
	return text.split("\n").map((line) => `   ${line}`).join("\n");
}

const SECTION_BREAK = "\n\n---\n\n";
const RENDER_ONLY_SCOPE = "Scope of this check: the render failures listed above only. The rest of the turn has already been checked; report nothing else.";

function failureList(failures: readonly RenderFailure[]): string {
	return failures.length === 0 ? "None recorded." : failures.map((failure, index) =>
		`${index + 1}. ${failureLabel(failure)} failed to render.\n   Error shown to the learner: ${failure.error}\n   Source:\n${indent(failure.source)}`).join("\n\n");
}

/** The user prompt of one check. `renderOnly`: a failure reported after the
 *  turn was already checked, so only the failures are in scope. */
export function assistantCheckPrompt(input: {
	kind: ChatKind | undefined;
	earlier: string;
	turn: string;
	failures: readonly RenderFailure[];
	renderOnly?: boolean;
}): string {
	return [
		`Session kind: ${KIND_LINE[input.kind ?? "teach"]}`,
		`Earlier conversation (context only):\n\n${input.earlier || "(none)"}`,
		`The teacher's latest turn (check this):\n\n${input.turn || "(nothing shown)"}`,
		`Render failures recorded for this turn:\n\n${failureList(input.failures)}`,
		...(input.renderOnly ? [RENDER_ONLY_SCOPE] : []),
	].join(SECTION_BREAK);
}

// ─── continuing the previous check's prompt ──────────────────────────────────
//
// A check's prompt is written to the provider's prompt cache and a fresh one
// is never read again. A prompt that starts with the previous check's whole
// text reads that text from the cache and writes only what was added, so a
// later check appends to the previous prompt for as long as that is possible.

/** Past this many tokens a check starts from a fresh prompt again. */
export const ASSISTANT_PROMPT_BUDGET_TOKENS = 80_000;

/** The prompt may fill at most half of the assistant model's context window. */
export function assistantPromptBudget(contextWindow: number | undefined): number {
	return contextWindow !== undefined && Number.isFinite(contextWindow) && contextWindow > 0
		? Math.min(ASSISTANT_PROMPT_BUDGET_TOKENS, Math.floor(contextWindow / 2))
		: ASSISTANT_PROMPT_BUDGET_TOKENS;
}

/** The last of the checked messages in record order: where a prompt built
 *  for them ends. Null when none is in the record. */
export function lastCheckedId(messages: readonly LhMessage[], checkedIds: ReadonlySet<string>): string | null {
	for (let i = messages.length - 1; i >= 0; i--) if (checkedIds.has(messages[i]!.id)) return messages[i]!.id;
	return null;
}

/** What to add after a prompt that ended at message `afterId`: the
 *  conversation since, and the turn to check. Null when the prompt cannot be
 *  continued: that message is gone, or a message to check is not after it. */
export function serializeContinuation(
	messages: readonly LhMessage[],
	checkedIds: ReadonlySet<string>,
	afterId: string,
): { between: string; turn: string } | null {
	const after = messages.findIndex((message) => message.id === afterId);
	const first = messages.findIndex((message) => checkedIds.has(message.id));
	if (after === -1 || first === -1 || first <= after) return null;
	const failed = failedOutputCallIds(messages);
	const recap = recapTextBlocks(messages, failed);
	const between: string[] = [];
	const turn: string[] = [];
	for (const [index, message] of messages.entries()) {
		if (index <= after) continue;
		const checked = checkedIds.has(message.id);
		if (!checked && index > first) continue; // later than the checked turn
		const text = segment(message, checked, failed, recap.get(message.id));
		if (text) (checked ? turn : between).push(text);
	}
	return { between: between.join("\n\n"), turn: turn.join("\n\n") };
}

/** The sections a check adds after the previous check's prompt, starting
 *  with the break that separates them from it. */
export function assistantCheckContinuation(input: {
	between: string;
	turn: string;
	failures: readonly RenderFailure[];
	renderOnly?: boolean;
}): string {
	return [
		"",
		`The check above is done. The conversation went on (context only):\n\n${input.between || "(nothing in between)"}`,
		`The teacher's next turn (check this):\n\n${input.turn || "(nothing shown)"}`,
		`Render failures recorded for this turn:\n\n${failureList(input.failures)}`,
		...(input.renderOnly ? [RENDER_ONLY_SCOPE] : []),
	].join(SECTION_BREAK);
}

export const ASSISTANT_CACHE_SHORT_MS = 5 * 60_000;
export const ASSISTANT_CACHE_LONG_MS = 60 * 60_000;
/** A prompt is continued only this far into its cache lifetime (as keep-warm pings are timed). */
export const ASSISTANT_CACHE_SAFE_SHARE = 0.9;

/** How long the provider keeps what a check's calls wrote to the prompt
 *  cache: an hour when every write was a one-hour write, five minutes
 *  otherwise. Null when nothing was written (no cache to continue from). */
export function assistantCacheLifetime(steps: ReadonlyArray<{ cacheWriteTokens?: number; cacheWrite1hTokens?: number }>): number | null {
	const writes = steps.filter((step) => (step.cacheWriteTokens ?? 0) > 0);
	if (writes.length === 0) return null;
	return writes.every((step) => step.cacheWrite1hTokens === step.cacheWriteTokens) ? ASSISTANT_CACHE_LONG_MS : ASSISTANT_CACHE_SHORT_MS;
}

/** The previous check's prompt, as the next check may continue it. */
export interface AssistantPromptBase {
	text: string;
	/** The last message that prompt covered. */
	lastId: string;
	/** When its request went out (ms). */
	sentAt: number;
	lifetimeMs: number;
}

/** One check's prompt. `cachedPrefixLength`: the prompt starts with the
 *  previous check's prompt, which is that many characters long. */
export interface AssistantCheckRequest {
	prompt: string;
	cachedPrefixLength?: number;
}

/** Build a check's prompt: the previous prompt plus what is new while the
 *  provider still caches that prompt, every message to check comes after it
 *  and the result fits `budgetTokens`; a fresh prompt otherwise. */
export function buildAssistantCheckRequest(input: {
	kind: ChatKind | undefined;
	messages: readonly LhMessage[];
	checkedIds: ReadonlySet<string>;
	failures: readonly RenderFailure[];
	renderOnly?: boolean;
	base?: AssistantPromptBase;
	now: number;
	budgetTokens?: number;
}): AssistantCheckRequest {
	const { base } = input;
	if (base && input.now >= base.sentAt && input.now - base.sentAt < base.lifetimeMs * ASSISTANT_CACHE_SAFE_SHARE) {
		const continuation = serializeContinuation(input.messages, input.checkedIds, base.lastId);
		if (continuation) {
			const added = assistantCheckContinuation({ ...continuation, failures: input.failures, renderOnly: input.renderOnly });
			if (memoryTokens(base.text) + memoryTokens(added) <= (input.budgetTokens ?? ASSISTANT_PROMPT_BUDGET_TOKENS)) {
				return { prompt: base.text + added, cachedPrefixLength: base.text.length };
			}
		}
	}
	const { earlier, turn } = serializeForAssistant(input.messages, input.checkedIds);
	return { prompt: assistantCheckPrompt({ kind: input.kind, earlier, turn, failures: input.failures, renderOnly: input.renderOnly }) };
}

// ─── severities ──────────────────────────────────────────────────────────────

/** A finding's severity. Checks saved before severities: what went to the
 *  teacher automatically (render, presentation) reads as an error, a
 *  possible mistake as a warning. */
export function findingSeverity(finding: Pick<AssistantFinding, "category" | "severity">): AssistantSeverity {
	return finding.severity ?? (finding.category === "content" ? "warning" : "error");
}

const SEVERITY_ORDER: Record<AssistantSeverity, number> = { error: 0, warning: 1, tip: 2 };
export function compareSeverity(a: AssistantSeverity, b: AssistantSeverity): number {
	return SEVERITY_ORDER[a] - SEVERITY_ORDER[b];
}

/** A check's findings: `render` findings pair with the reported failures in
 *  order (the prompt lists them numbered and asks for one each) and carry
 *  their failure; a failure the assistant said nothing about still gets a
 *  finding, an error. Render findings beyond the failures, presentation and
 *  content findings follow as the assistant wrote them. */
export function checkFindings(failures: readonly RenderFailure[], findings: readonly AssistantFinding[]): AssistantFinding[] {
	const render = findings.filter((finding) => finding.category === "render");
	const paired = failures.map((failure, index): AssistantFinding => {
		const recorded = { kind: failure.kind, ...(failure.language ? { language: failure.language } : {}), source: failure.source, error: failure.error };
		const diagnosis = render[index];
		return diagnosis
			? { ...diagnosis, severity: findingSeverity(diagnosis), failure: recorded }
			: { category: "render", severity: "error", summary: `${failureLabel(failure)} failed to render.`, detail: failure.error, failure: recorded };
	});
	return [
		...paired,
		...render.slice(failures.length),
		...findings.filter((finding) => finding.category !== "render"),
	].map((finding) => ({ ...finding, severity: findingSeverity(finding) }));
}

// ─── the note to the teacher ─────────────────────────────────────────────────

export const ASSISTANT_NOTE_INTRO = "Teaching assistant check: the points below are wrong or broken in what you sent the learner. Fix each one in this turn: send only the corrected part (not the whole message), tell the learner in one line what it replaces, then continue where you left off. If, after checking, a point is not actually wrong, leave it and say nothing about it.";
export const ASSISTANT_NOTE_NEXT_TURN_INTRO = "Teaching assistant check: the points below are wrong or broken in what you sent the learner earlier. While replying to the learner's latest input, fix each one: send only the corrected part (not the whole message) and say in one line what it replaces. If, after checking, a point is not actually wrong, leave it and say nothing about it.";
export const ASSISTANT_STEER_PRACTICE_RULE = "Send it as plain text. Do not call conclude or problem for this; the current problem stays open.";

/** What a learner-visible fallback sends (a click when automatic turns are off). */
export const ASSISTANT_SEND_INTRO = "The teaching assistant flagged the following in your earlier message. Check each point and correct it if it is right:";

/** The learner-visible message for these findings: Redo now when the
 *  connection allows no automatic turn. */
export function assistantSendText(findings: readonly Pick<AssistantFinding, "category" | "summary" | "detail">[]): string {
	// The learner's own comment goes as their words, with where they clicked.
	if (learnerComments(findings)) return findings.map((finding) => `${finding.summary}\n\n(${finding.detail})`).join("\n\n");
	return `${ASSISTANT_SEND_INTRO}\n\n${findings.map((finding, index) => `${index + 1}. ${finding.summary}\n${finding.detail}`).join("\n\n")}`;
}

function noteItem(finding: AssistantFinding): string {
	const failure = finding.failure;
	if (failure) {
		const label = failureLabel(failure as RenderFailure);
		return [
			`${label} failed to render. The learner saw this error and the raw source instead of the ${failure.kind === "math" ? "formula" : "figure"}:`,
			indent(failure.error),
			...(finding.detail !== failure.error ? [indent(`Likely cause and fix (from the teaching assistant): ${finding.detail}`)] : []),
			"   Source that failed:",
			indent(failure.source),
		].join("\n");
	}
	const figure = finding.figure;
	if (finding.category === "comment" && figure) {
		return [
			`(learner comment on a figure) ${finding.summary}`,
			indent(`Where: ${figure.location}`),
			"   Figure source:",
			indent(figure.source),
		].join("\n");
	}
	return `(${finding.category}) ${finding.summary}\n${indent(finding.detail)}`;
}

/** The note's intro when the learner asked for a figure to be changed. */
export const LEARNER_COMMENT_NOTE_INTRO = "The learner commented on a figure you sent and asked for it to be changed. Change it in this turn: send only the corrected figure, say in one line what it replaces, then continue where you left off. If the figure is right as it is, say so in one line and why.";
/** The side correction's header for the learner's comments. */
export const LEARNER_COMMENT_CORRECTION_HEADER = "The learner's comment on a figure (change the figure to address it; if it is right as it is, change nothing and say why):";

/** Whether these findings are the learner's own comments. */
export function learnerComments(findings: readonly Pick<AssistantFinding, "category">[]): boolean {
	return findings.length > 0 && findings.every((finding) => finding.category === "comment");
}

/** The model-facing text of a redo's note. */
export function assistantRedoNoteText(input: { kind: ChatKind | undefined; findings: readonly AssistantFinding[]; when: "now" | "next-turn" }): string {
	const base = learnerComments(input.findings) ? LEARNER_COMMENT_NOTE_INTRO : input.when === "now" ? ASSISTANT_NOTE_INTRO : ASSISTANT_NOTE_NEXT_TURN_INTRO;
	const intro = input.kind === "practice" ? `${base} ${ASSISTANT_STEER_PRACTICE_RULE}` : base;
	return `${intro}\n\n${input.findings.map((finding, index) => `${index + 1}. ${noteItem(finding)}`).join("\n\n")}`;
}

/** The note telling the teacher what a side correction changed. */
export function assistantCorrectionNoteText(edits: readonly AssistantCorrectionEdit[], optionsChanged: boolean, learner = false): string {
	const items = edits.map((edit, index) => `${index + 1}. In ${edit.toolCallId ? "your question" : "your message"}, this text:\n${indent(edit.original)}\n   now reads:\n${indent(edit.replacement)}`);
	return [
		learner
			? "Learner-requested correction: while the learner's question was open, they commented on a figure you sent and it was changed in place. The learner saw the corrected version, and your messages above already show it."
			: "Teaching assistant correction: while the learner's question was open, parts of what you sent were wrong or broken, and they were corrected in place. The learner saw the corrected version, and your messages above already show it.",
		items.join("\n\n"),
		...(optionsChanged ? ["The question's options changed, so the learner's earlier choice was cleared and they chose again."] : []),
		"Do not send these corrections again. Continue from the learner's latest input.",
	].join("\n\n");
}

export function assistantSteerId(checkId: string, redoId: string): string {
	return `steer_${checkId}_${redoId}`;
}

/** The marker the wake pipeline delivers. Never rendered: the check's card
 *  shows the learner what was found. No jobId in the details (it is not a job). */
export function buildAssistantCheckSteer(chatId: string, checkId: string, steerId: string, content: string, failureKeys: readonly string[] = []): LhMarkerMessage {
	return {
		id: steerId,
		role: "custom",
		customType: "assistant-check",
		content,
		display: false,
		details: { chatId, checkId, failureKeys: [...failureKeys] },
		timestamp: Date.now(),
	};
}

/** A check's redos, with an old check's single note read as one. */
export function redosOf(check: Pick<AssistantCheck, "redos" | "repair" | "findings">): AssistantRedo[] {
	if (check.redos) return check.redos;
	if (!check.repair) return [];
	const findings = check.findings.flatMap((finding, index) => finding.category === "content" ? [] : [index]);
	return [{ id: "r_legacy", findings, at: "", via: "now", steerId: check.repair.steerId, content: check.repair.content }];
}

/** Whether a redo's note has reached the transcript. */
export function redoDelivered(redo: Pick<AssistantRedo, "steerId">, messages: readonly LhMessage[]): boolean {
	return !!redo.steerId && messages.some((message) => message.id === redo.steerId);
}

/** A note still owed to the teacher: written, not yet in the transcript.
 *  `now` notes are queued at once; `next-turn` notes and a finished
 *  correction's note ride the next learner-started turn. */
export function redoOwed(redo: AssistantRedo, messages: readonly LhMessage[]): boolean {
	return !!redo.steerId && !!redo.content && !redoDelivered(redo, messages);
}

/** The redos whose notes ride a learner-started turn. */
export function ridesNextTurn(redo: AssistantRedo): boolean {
	return redo.via === "next-turn" || redo.via === "correction";
}

// ─── the card ────────────────────────────────────────────────────────────────

/** `open`: nothing done yet. `fixing`: a note waits for the teacher, or a
 *  correction is being written. `fixed`: the note reached the teacher.
 *  `next-turn`: the note waits for the next learner-started turn.
 *  `corrected`: fixed in place. `unchanged`: the teacher checked and found
 *  nothing to change. `failed`: the correction could not be made. */
export type AssistantFindingStatus = "open" | "fixing" | "fixed" | "next-turn" | "corrected" | "unchanged" | "failed";

export interface AssistantFindingView {
	/** Index in the check's findings: what the card's buttons name. */
	index: number;
	category: AssistantFinding["category"];
	severity: AssistantSeverity;
	summary: string;
	detail: string;
	status: AssistantFindingStatus;
	/** A done correction's edits. */
	edits?: AssistantCorrectionEdit[];
	optionsChanged?: { toolCallId: string; redoId: string };
	/** The teacher's words on why it changed nothing (or not everything). */
	reason?: string;
}

/** Before `unchanged` existed, an empty correction was saved as failed with this error. */
const LEGACY_UNCHANGED_ERROR = "The teacher found nothing to change.";

/** A saved check as the client reads it (GET /api/chats/:id/assistant-checks). */
export interface AssistantCheckView {
	id: string;
	messageId: string;
	at: string;
	/** Not dismissed, most severe first. */
	findings: AssistantFindingView[];
	/** Errors were not redone automatically: why. */
	manual?: "limit" | "background-off";
	/** `learner`: the learner's own comment on a figure. */
	origin?: "learner";
}

/** The card's view of a check, or null when nothing on it is left to show. */
export function assistantCheckView(check: AssistantCheck, messages: readonly LhMessage[]): AssistantCheckView | null {
	if (check.dismissedAt) return null;
	const redos = redosOf(check);
	const findings: AssistantFindingView[] = [];
	for (const [index, finding] of check.findings.entries()) {
		if (finding.dismissedAt) continue;
		const redo = redos.filter((entry) => entry.findings.includes(index)).at(-1);
		let status: AssistantFindingStatus = "open";
		let edits: AssistantCorrectionEdit[] | undefined;
		let optionsChanged: AssistantFindingView["optionsChanged"];
		let reason: string | undefined;
		if (redo?.via === "correction") {
			const correction = redo.correction;
			const state = correction?.state === "failed" && correction.error === LEGACY_UNCHANGED_ERROR ? "unchanged" : correction?.state ?? "failed";
			status = state === "running" ? "fixing" : state === "done" ? "corrected" : state === "unchanged" ? "unchanged" : "failed";
			reason = correction?.reason;
			if (state === "done") {
				edits = redo.correction?.edits;
				if (redo.correction?.optionsChanged) optionsChanged = { ...redo.correction.optionsChanged, redoId: `${check.id}:${redo.id}` };
			}
		} else if (redo) {
			status = redoDelivered(redo, messages) ? "fixed" : redo.via === "now" ? "fixing" : "next-turn";
		} else if (check.sentAt && finding.category === "content") {
			status = "fixed";
		}
		findings.push({
			index, category: finding.category, severity: findingSeverity(finding), summary: finding.summary, detail: finding.detail, status,
			...(edits ? { edits } : {}), ...(optionsChanged ? { optionsChanged } : {}), ...(reason ? { reason } : {}),
		});
	}
	if (findings.length === 0) return null;
	findings.sort((a, b) => compareSeverity(a.severity, b.severity) || a.index - b.index);
	return { id: check.id, messageId: check.messageId, at: check.at, findings, ...(check.manual ? { manual: check.manual } : {}), ...(check.origin ? { origin: check.origin } : {}) };
}

// ─── where a card shows ──────────────────────────────────────────────────────

/** Per assistant view message, the part index a check's card renders before
 *  (parts.length: after the last part): right after the step its anchor
 *  message produced. An anchor the view shows no step for (a turn ending in
 *  a recap moved above its delivery projects nothing) falls back to the
 *  nearest earlier assistant message of `record` that has one. A dismissed
 *  check, or one with no place in the view, is left out. */
export function assistantCheckAnchors<T extends Pick<AssistantCheck, "messageId" | "dismissedAt">>(view: readonly LhViewMessage[], checks: readonly T[], record: readonly Pick<LhMessage, "id" | "role">[] = []): Map<string, Map<number, T[]>> {
	const out = new Map<string, Map<number, T[]>>();
	const shown = checks.filter((check) => !check.dismissedAt);
	if (shown.length === 0) return out;
	const stepped = new Set<string>();
	for (const message of view) {
		if (message.role !== "assistant") continue;
		for (const part of message.parts) if (part.type === "step-start" && typeof part.sourceMessageId === "string") stepped.add(part.sourceMessageId);
	}
	const placeOf = (anchor: string): string => {
		if (stepped.has(anchor)) return anchor;
		const at = record.findIndex((message) => message.id === anchor);
		for (let i = at - 1; i >= 0; i--) {
			const message = record[i]!;
			if (message.role === "user") break; // never above the learner's input
			if (message.role === "assistant" && stepped.has(message.id)) return message.id;
		}
		return anchor;
	};
	const anchorOf = new Map(shown.map((check) => [check, placeOf(check.messageId)] as const));
	for (const message of view) {
		if (message.role !== "assistant") continue;
		for (const check of shown) {
			const start = message.parts.findIndex((part) => part.type === "step-start" && part.sourceMessageId === anchorOf.get(check));
			if (start === -1) continue;
			let end = message.parts.length;
			for (let i = start + 1; i < message.parts.length; i++) {
				if (message.parts[i]!.type === "step-start") { end = i; break; }
			}
			let places = out.get(message.id);
			if (!places) out.set(message.id, places = new Map());
			const list = places.get(end) ?? [];
			list.push(check);
			places.set(end, list);
		}
	}
	return out;
}

// ─── side corrections ────────────────────────────────────────────────────────
//
// With a question open the teacher cannot take a turn (the question's call
// must be closed first), so a redo then rewrites the broken parts in place:
// a side call proposes exact replacements, and they are applied to the
// teacher's own messages since the learner last spoke.

/** One replacement a side call proposes. No `toolCallId`: the text is in
 *  the message's prose. */
export interface CorrectionEditRequest {
	messageId: string;
	toolCallId?: string;
	find: string;
	replace: string;
}

function countIn(haystack: string, needle: string): number {
	if (!needle) return 0;
	let count = 0;
	for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) count++;
	return count;
}

function stringLeaves(value: unknown, out: string[]): void {
	if (typeof value === "string") out.push(value);
	else if (Array.isArray(value)) for (const item of value) stringLeaves(item, out);
	else if (value && typeof value === "object") for (const item of Object.values(value)) stringLeaves(item, out);
}

function replaceInLeaves(value: unknown, find: string, replace: string): unknown {
	if (typeof value === "string") return value.includes(find) ? value.replace(find, () => replace) : value;
	if (Array.isArray(value)) return value.map((item) => replaceInLeaves(item, find, replace));
	if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceInLeaves(item, find, replace)]));
	return value;
}

function optionsOf(value: unknown, out: unknown[] = []): unknown[] {
	if (Array.isArray(value)) for (const item of value) optionsOf(item, out);
	else if (value && typeof value === "object") {
		for (const [key, item] of Object.entries(value)) {
			if (key === "options") out.push(item);
			else optionsOf(item, out);
		}
	}
	return out;
}

/** The tool calls a correction may edit: what the learner reads as the
 *  teacher's words (a send_to_user message, a question). */
function editableCall(name: string): boolean {
	return name === SEND_TO_USER_TOOL || (QUESTION_TOOLS as readonly string[]).includes(name);
}

/** The teacher's messages a correction may edit, as the side call reads
 *  them: each message's prose, and each editable call's arguments. */
export function correctionTargetsText(messages: readonly LhMessage[]): string {
	const out: string[] = [];
	for (const message of messagesSinceLearner(messages)) {
		if (message.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted") continue;
		const prose = message.content.flatMap((block) => block.type === "text" && block.text.trim() ? [block.text] : []).join("\n\n");
		if (prose) out.push(`[message ${message.id}, prose]\n${prose}`);
		for (const block of message.content) {
			if (block.type === "toolCall" && editableCall(block.name)) out.push(`[message ${message.id}, tool call ${block.id} (${block.name}) arguments]\n${json(block.arguments, 20_000)}`);
		}
	}
	return out.join("\n\n");
}

/** Apply a side call's replacements to the record's messages. Each `find`
 *  must occur exactly once in its target (the message's prose, or the
 *  call's string arguments, read as stored, not as JSON), and an edited
 *  question must still be a valid question. Pure; returns the problem
 *  instead when an edit cannot be applied. */
export function applyCorrectionEdits(messages: readonly LhMessage[], edits: readonly CorrectionEditRequest[]):
	| { ok: true; messages: LhMessage[]; edits: AssistantCorrectionEdit[]; optionsChanged?: { toolCallId: string } }
	| { ok: false; problem: string } {
	if (edits.length === 0) return { ok: false, problem: "No edits were given." };
	const allowed = new Set(messagesSinceLearner(messages).map((message) => message.id));
	const next = [...messages];
	const applied: AssistantCorrectionEdit[] = [];
	let optionsChanged: { toolCallId: string } | undefined;
	for (const [n, edit] of edits.entries()) {
		const label = `Edit ${n + 1}`;
		if (!edit.find || edit.find === edit.replace) return { ok: false, problem: `${label}: find must be non-empty and differ from replace.` };
		const index = next.findIndex((message) => message.id === edit.messageId);
		const message = next[index];
		if (!message || message.role !== "assistant" || !allowed.has(message.id)) return { ok: false, problem: `${label}: message ${edit.messageId} is not one of the teacher's messages listed.` };
		if (edit.toolCallId === undefined) {
			const count = message.content.reduce((sum, block) => sum + (block.type === "text" ? countIn(block.text, edit.find) : 0), 0);
			if (count !== 1) return { ok: false, problem: `${label}: the text to find occurs ${count} times in the prose of message ${edit.messageId}; it must occur exactly once. Quote more of it.` };
			let done = false;
			const content = message.content.map((block) => {
				if (done || block.type !== "text" || !block.text.includes(edit.find)) return block;
				done = true;
				return { ...block, text: block.text.replace(edit.find, () => edit.replace) };
			});
			next[index] = { ...message, content } as LhMessage;
		} else {
			const blockIndex = message.content.findIndex((block) => block.type === "toolCall" && block.id === edit.toolCallId);
			const block = message.content[blockIndex];
			if (!block || block.type !== "toolCall" || !editableCall(block.name)) return { ok: false, problem: `${label}: tool call ${edit.toolCallId} is not an editable call of message ${edit.messageId}.` };
			const leaves: string[] = [];
			stringLeaves(block.arguments, leaves);
			const count = leaves.reduce((sum, leaf) => sum + countIn(leaf, edit.find), 0);
			if (count !== 1) return { ok: false, problem: `${label}: the text to find occurs ${count} times in the arguments of tool call ${edit.toolCallId} (read as the stored strings, not as JSON escapes); it must occur exactly once. Quote more of it.` };
			const args = replaceInLeaves(block.arguments, edit.find, edit.replace) as typeof block.arguments;
			if ((QUESTION_TOOLS as readonly string[]).includes(block.name)) {
				if (!parseQuestionInput(block.name, args)) return { ok: false, problem: `${label}: the edited question is no longer a valid ${block.name} call.` };
				if (JSON.stringify(optionsOf(block.arguments)) !== JSON.stringify(optionsOf(args))) optionsChanged = { toolCallId: block.id };
			}
			const content = [...message.content];
			content[blockIndex] = { ...block, arguments: args };
			next[index] = { ...message, content } as LhMessage;
		}
		applied.push({ messageId: edit.messageId, ...(edit.toolCallId ? { toolCallId: edit.toolCallId } : {}), original: edit.find, replacement: edit.replace });
	}
	return { ok: true, messages: next, edits: applied, ...(optionsChanged ? { optionsChanged } : {}) };
}
