import { Type } from "typebox";
import type { PiEngine } from "../models.ts";
import { runSubmitAgent } from "./submit-agent.ts";
import { callUsageSteps } from "../../core/fallback-usage.ts";
import type { CallUsage } from "../../core/contracts/chat.ts";
import type { CorrectionEditRequest } from "../../core/assistant-check.ts";

/**
 * THE SIDE CORRECTION: while a question is open the teacher cannot take a
 * turn, so a teaching-assistant redo is done here instead. One call on the
 * conversation's own model reads the conversation, the teacher's messages
 * since the learner last spoke and what the assistant flagged, and proposes
 * exact replacements. The question stays open.
 *
 * This module is the model call only. Applying the edits is
 * core/assistant-check.ts applyCorrectionEdits (run here too, as the submit
 * seam's validation, so a replacement that does not match exactly once goes
 * back to the model); saving them is agent/subagents/assistant-checker.ts.
 */

export const TEACHER_CORRECTION_INSTRUCTIONS = `You are the teacher in a learning app, correcting your own message while the learner is answering a question you asked. The teaching assistant found problems in what you sent. You cannot send a new message now; instead you replace the broken or wrong text in place, and the learner sees the corrected version.

You are given the earlier conversation (context only), your messages since the learner last spoke (each target is labeled with its message id, and with its tool call id when it is a tool call's arguments), and the problems to fix.

Each problem is to be fixed if it is real. That includes display problems, not only wrong content: a figure label that is missing, misplaced or crossed by a line, a layout that is hard to read. Fix those even though the content is right. Give no edit for a problem only when what the assistant describes is not actually so (for example, the label it says is missing is in the figure's code).

For each problem you fix, give the edits that fix it:
- find: text copied exactly from one target as stored. For a tool call, copy from one string value of its arguments, as the string reads (a newline is a newline, not the two characters \\n). It must occur exactly once in that target, so quote enough of it.
- replace: the corrected text, in the same language, format and notation as the original.
- An edit may be as large as the fix needs: a whole sentence, several lines of a figure's code, or a question's options and explanation together.
- Leave everything the problems do not cover unchanged. Do not reword or restyle other text.
- A question's options may be corrected when they are wrong, but keep its answer key, options and explanation consistent with each other.

Finish by calling submit_correction exactly once. When you give no edit for some problem, say why in reason: one short sentence per such problem, in the learner's language, naming what you checked. Submit an empty edits list, with reason, when nothing needs to change.`;

export const SUBMIT_CORRECTION_TOOL = "submit_correction";
export const TEACHER_CORRECTION_MAX_TURNS = 4;

const submitCorrectionInput = Type.Object({
	edits: Type.Array(Type.Object({
		messageId: Type.String({ minLength: 1, description: "The message the text is in." }),
		toolCallId: Type.Optional(Type.String({ minLength: 1, description: "The tool call whose arguments hold the text. Omit for the message's prose." })),
		find: Type.String({ minLength: 1, description: "Text copied exactly from the target; it must occur there exactly once." }),
		replace: Type.String({ description: "The corrected text." }),
	}), { description: "The replacements, in any order. Empty when nothing needs to change." }),
	reason: Type.Optional(Type.String({ description: "Why a problem got no edit, one short sentence per such problem, in the learner's language. Required when edits is empty." })),
});

/** What the teacher submitted: its edits, and why it left a problem alone. */
export interface TeacherCorrection {
	edits: CorrectionEditRequest[];
	reason?: string;
}

function fillCorrection(input: { edits?: unknown; reason?: unknown }): TeacherCorrection {
	const out: CorrectionEditRequest[] = [];
	for (const item of Array.isArray(input.edits) ? input.edits : []) {
		const { messageId, toolCallId, find, replace } = (item ?? {}) as Record<string, unknown>;
		if (typeof messageId !== "string" || typeof find !== "string" || typeof replace !== "string") continue;
		out.push({ messageId, ...(typeof toolCallId === "string" && toolCallId ? { toolCallId } : {}), find, replace });
	}
	const reason = typeof input.reason === "string" ? input.reason.trim() : "";
	return { edits: out, ...(reason ? { reason } : {}) };
}

export interface TeacherCorrectionRun {
	prompt: string;
	engine: PiEngine;
	modelId: string;
	/** The edits' check against the current record: a problem string sends
	 *  the submission back to the model. */
	validate: (edits: CorrectionEditRequest[]) => string | null;
	signal?: AbortSignal;
	chatId?: string;
	onUsage?: (steps: CallUsage[]) => void;
	/** A learner clicked for this: skip the background request queue. */
	foreground?: boolean;
}

/** Run one correction. Provider failures throw; a run that never submits throws. */
export async function runTeacherCorrection(run: TeacherCorrectionRun): Promise<TeacherCorrection> {
	return runSubmitAgent<TeacherCorrection>({
		role: "teacher",
		toolName: SUBMIT_CORRECTION_TOOL,
		toolDescription: "Submit the in-place corrections. Call exactly once, as the last thing you do.",
		parameters: submitCorrectionInput,
		fill: fillCorrection,
		validate: ({ edits, reason }) => edits.length > 0 ? run.validate(edits)
			: reason ? null : "Nothing was changed: say why in reason (what you checked, and why it is not actually wrong).",
		systemPrompt: TEACHER_CORRECTION_INSTRUCTIONS,
		prompt: run.prompt,
		engine: run.engine,
		signal: run.signal,
		onStep: (usage) => run.onUsage?.(callUsageSteps(usage, run.modelId)),
		neverSubmitted: "The correction finished without submitting.",
		maxTurns: TEACHER_CORRECTION_MAX_TURNS,
		chatId: run.chatId,
		...(run.foreground ? { bypassWorkerRequestAdmission: true } : {}),
	});
}
