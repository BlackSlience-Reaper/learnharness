import { Type } from "typebox";
import type { TextContent } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { PiEngine } from "../models.ts";
import { runSubmitAgent } from "./submit-agent.ts";
import { readTool } from "../tools/read.ts";
import { lsTool } from "../tools/ls.ts";
import { findTool } from "../tools/find.ts";
import { grepTool } from "../tools/grep.ts";
import { createPdfTextTools } from "../tools/pdf-text.ts";
import { callUsageSteps } from "../../core/fallback-usage.ts";
import type { AssistantFinding, CallUsage } from "../../core/contracts/chat.ts";

/**
 * THE TEACHING ASSISTANT: after a teacher turn settles, one cheap-slot run
 * reads what the turn showed the learner (and the render failures the app
 * recorded for it) and submits its findings. It can open the learner's
 * source files to check a formula or a page reference.
 *
 * This module is the model call only. When it runs and what happens to the
 * findings is src/server/assistant-check.ts; what it reads is built by
 * src/core/assistant-check.ts. It imports nothing from src/server.
 */

export const TEACHING_ASSISTANT_INSTRUCTIONS = `You are the teaching assistant in a learning app. After each turn of the teacher you check what the teacher just sent to the learner and report problems. You do not talk to the learner and you do not rewrite the lesson.

You are given the earlier conversation (context only), the teacher's latest turn (the part to check), and any render failures the app recorded for that turn: a diagram, formula or code block that failed to compile, where the learner saw an error and the raw source instead.

In a longer session the input holds several rounds one after another: a turn that was checked before, then the conversation that followed, then the next turn. Check only the last turn marked "(check this)" and the render failures listed after it. Everything above it is context, including the earlier turns and their render failures: they were already checked.

Check the latest turn for three kinds of problem:

1. render: every render failure listed is a real problem. For each one, work out the cause from the error and the source, and say how to fix it.
2. presentation: the learner sees something broken although nothing reported an error. Raw LaTeX or markup shown as text, an unclosed code fence or math delimiter, a reference to a figure, table or attachment that is not there, an empty or cut-off message, a question whose options or figure are missing.
3. content: the teaching is wrong. A formula, symbol or sign that contradicts the source material or what was established earlier in the session, an arithmetic or algebra error, a factual error, a question whose stated answer, options and explanation do not agree with each other.

Give every finding a severity, judged by what it does to the learner right now:
- error: the learner cannot go on correctly. Every listed render failure; a question that cannot be answered as shown (options or figure missing, or its stated answer contradicting its own options); a wrong formula, fact or step the learner is being asked to use in this step.
- warning: something is wrong or broken, but the learner can go on: a wrong formula or fact mentioned in passing, a broken part the current step does not need.
- tip: minor: inconsistent notation, a slightly-off detail, a small slip that does not change the result.

Rules:
- Report only what you can point to, and quote the exact text. If you are not sure something is wrong, leave it out: a false alarm costs the learner more than a missed detail.
- Do not report style, wording, teaching approach, level of detail, or anything you would simply have done differently.
- For content checks, use the file tools to open the source material the conversation names (a textbook, notes, a PDF) when a formula, symbol, page or figure reference needs checking. Read only what you need. If you cannot open the source, check against the conversation alone.
- The teacher's tool results are shown to you for reference; the learner does not see them, so a problem there is not a finding.
- Write each finding in the language the learner uses.

Finish by calling submit_review exactly once. Submit an empty findings list when the turn is fine.`;

/** Model calls one check may make, tool use included. */
export const TEACHING_ASSISTANT_MAX_TURNS = 8;
export const SUBMIT_REVIEW_TOOL = "submit_review";

const submitReviewInput = Type.Object({
	findings: Type.Array(Type.Object({
		category: Type.Union([Type.Literal("render"), Type.Literal("presentation"), Type.Literal("content")], {
			description: "render: a listed render failure. presentation: shown broken without an error. content: the teaching is wrong.",
		}),
		severity: Type.Union([Type.Literal("error"), Type.Literal("warning"), Type.Literal("tip")], {
			description: "error: the learner cannot go on correctly. warning: wrong or broken, but the learner can go on. tip: minor.",
		}),
		summary: Type.String({ minLength: 1, description: "One sentence naming the problem, in the learner's language." }),
		detail: Type.String({ minLength: 1, description: "What is wrong, the exact text it is in, and how to fix it." }),
	}), { description: "Every problem found, render failures first and in the order they were listed. Empty when the turn is fine." }),
});

/** The source-reading tools: the teacher's learner-file set, and text-only
 *  PDF reading. All read-only; File access settings apply to every one. */
export function teachingAssistantTools(): Record<string, AgentTool<any>> {
	return { read: readTool, ls: lsTool, find: findTool, grep: grepTool, ...createPdfTextTools() };
}

function fillFindings(input: { findings?: unknown }): AssistantFinding[] {
	const out: AssistantFinding[] = [];
	for (const item of Array.isArray(input.findings) ? input.findings : []) {
		const { category, severity, summary, detail } = (item ?? {}) as Record<string, unknown>;
		if (category !== "render" && category !== "presentation" && category !== "content") continue;
		if (typeof summary !== "string" || !summary.trim() || typeof detail !== "string" || !detail.trim()) continue;
		// A weak model that leaves the severity out: a render failure is an error, the rest a warning.
		const picked = severity === "error" || severity === "warning" || severity === "tip" ? severity : category === "render" ? "error" : "warning";
		out.push({ category, severity: picked, summary: summary.trim(), detail: detail.trim() });
	}
	return out;
}

export interface TeachingAssistantRun {
	/** The built user prompt (core/assistant-check.ts buildAssistantCheckRequest). */
	prompt: string;
	/** The prompt starts with the previous check's prompt, this many characters
	 *  long. It is sent as two text blocks divided there, so the provider reads
	 *  the first from its prompt cache: a cache read needs the earlier request's
	 *  end to be a block boundary of the new one. */
	cachedPrefixLength?: number;
	engine: PiEngine;
	/** The engine's provider-qualified model id, for usage stamps. */
	modelId: string;
	signal?: AbortSignal;
	chatId?: string;
	/** Money channel: every model call's usage, as it completes. */
	onUsage?: (steps: CallUsage[]) => void;
}

/** The prompt as the user message's content: one string, or two text blocks
 *  divided where the previous check's prompt ends. */
export function promptBlocks(prompt: string, cachedPrefixLength: number | undefined): string | TextContent[] {
	if (cachedPrefixLength === undefined || cachedPrefixLength <= 0 || cachedPrefixLength >= prompt.length) return prompt;
	return [{ type: "text", text: prompt.slice(0, cachedPrefixLength) }, { type: "text", text: prompt.slice(cachedPrefixLength) }];
}

/** Run one check. Provider failures throw; an abort throws an AbortError; a
 *  run that never submits throws. */
export async function runTeachingAssistant(run: TeachingAssistantRun): Promise<AssistantFinding[]> {
	return runSubmitAgent<AssistantFinding[]>({
		role: "teachingAssistant",
		toolName: SUBMIT_REVIEW_TOOL,
		toolDescription: "Submit the result of the check. Call exactly once, as the last thing you do.",
		parameters: submitReviewInput,
		fill: fillFindings,
		systemPrompt: TEACHING_ASSISTANT_INSTRUCTIONS,
		prompt: promptBlocks(run.prompt, run.cachedPrefixLength),
		engine: run.engine,
		signal: run.signal,
		onStep: (usage) => run.onUsage?.(callUsageSteps(usage, run.modelId)),
		neverSubmitted: "The teaching assistant finished without submitting a review.",
		extraTools: teachingAssistantTools(),
		maxTurns: TEACHING_ASSISTANT_MAX_TURNS,
		chatId: run.chatId,
	});
}
