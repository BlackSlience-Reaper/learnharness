/**
 * Groups in the teacher's turn (owner, 2026-12-05): a run of the turn's
 * working rows — tool calls, Agent's thinking, Retrying… lines, the plan,
 * the probe assessment, answered questions, subagent dispatches and
 * settled teaching-assistant checks — folds into ONE collapsed summary
 * row, the way Claude Code's desktop app shows "Ran 3 commands, started
 * preview, resized browser, and 2 more actions". Prose and anything still
 * waiting on the learner stay outside and break the run.
 *
 * Pure: chat.tsx renders the rows, tool-run-group.tsx draws the group.
 */

import { QUESTION_TOOLS, toolActivityLabel } from "@/src/core";
import type { LhViewPart } from "@/src/core";

/** Built-in tools whose transcript row is the plain one-line tool card. */
export const QUIET_TOOLS: ReadonlySet<string> = new Set([
	"read", "ls", "find", "grep", "list_sessions", "list_propositions", "memory_read",
]);

/** Built-in background dispatches and the name their card shows. */
const DISPATCH_LABELS: Readonly<Record<string, string>> = { research: "research", pdf: "PDF reader" };

/** Member roles fold into a group; glue rides inside one (an empty text
 *  part, a plain step boundary, a question waiting in the dock); break ends it. */
export type RunRole = "tool" | "thinking" | "retry" | "plan" | "assessment" | "question" | "dispatch" | "check" | "glue" | "break";

/** The bit of a teaching-assistant check the grouping reads. */
export interface RunCheck {
	findings: ReadonlyArray<{ status: string }>;
}

export interface RunContext {
	/** Tool names with a built-in or reserved presentation. */
	reserved: ReadonlySet<string>;
	/** Plugin tool names with their own renderer. */
	customRenderers: ReadonlySet<string>;
	/** A plugin call shown as the dispatch card. */
	dispatched: (part: LhViewPart) => boolean;
	/** The step boundary at this index shows the side-question entry or the teach divider. */
	stepCarries: (index: number) => boolean;
	/** The teaching-assistant checks placed at this boundary (index = parts.length: the turn's end). */
	checksAt: (index: number) => readonly RunCheck[] | undefined;
	/** A question call shown as the malformed-question retry card. */
	malformed: (part: LhViewPart) => boolean;
	/** A later turn has started a question: every answered question here may fold. */
	laterQuestion: boolean;
}

/** A finding nobody has to act on any more. */
const SETTLED: ReadonlySet<string> = new Set(["fixed", "corrected", "next-turn"]);
const settled = (checks: readonly RunCheck[]) => checks.every((check) => check.findings.every((finding) => SETTLED.has(finding.status)));

/** chat.tsx's own rule: a tool call that errored back to the agent shows
 *  as a Retrying… line; an abort stays silent. */
export function isRetryPart(part: LhViewPart): boolean {
	return part.state === "output-error" && part.type.startsWith("tool-") && part.errorText !== "Operation aborted";
}

function boundaryRole(index: number, ctx: RunContext): RunRole {
	const checks = ctx.checksAt(index);
	if (!checks?.length) return "glue";
	return settled(checks) ? "check" : "break";
}

export function runRole(part: LhViewPart, index: number, ctx: RunContext): RunRole {
	if (part.pluginProblem || part.pluginQuestion) return "break";
	if (isRetryPart(part)) return "retry";
	switch (part.type) {
		case "reasoning":
			// A folded recap is prose the learner already has, not thinking.
			return part.recap === true ? "break" : "thinking";
		case "step-start":
			return ctx.stepCarries(index) ? "break" : boundaryRole(index, ctx);
		case "text":
			return part.text?.trim() ? "break" : "glue";
		case "data-plan-block":
			return "plan";
	}
	if (!part.type.startsWith("tool-")) return "glue";
	const tool = part.type.slice("tool-".length);
	if (QUIET_TOOLS.has(tool)) return "tool";
	if (tool === "plan_init") return "plan";
	if (tool === "probe_done") return "assessment";
	if (tool in DISPATCH_LABELS) return "dispatch";
	if ((QUESTION_TOOLS as readonly string[]).includes(tool)) {
		if (ctx.malformed(part)) return "break";
		// Unanswered questions live in the dock and render nothing here.
		return part.state === "output-available" ? "question" : "glue";
	}
	if (ctx.reserved.has(tool)) return "break";
	// A plugin tool: its background or dispatch card, or the plain fallback row.
	if (part.background || ctx.dispatched(part)) return "dispatch";
	if (ctx.customRenderers.has(tool)) return "break";
	return "tool";
}

/** Any question call: a built-in question tool (in any state, a failed
 *  attempt included) or a plugin question. */
export function isQuestionPart(part: LhViewPart): boolean {
	return !!part.pluginQuestion || (part.type.startsWith("tool-") && (QUESTION_TOOLS as readonly string[]).includes(part.type.slice("tool-".length)));
}

/** Per message: whether a later teacher message starts a question. */
export function laterQuestionFlags(messages: ReadonlyArray<{ role: string; parts: readonly LhViewPart[] }>): boolean[] {
	const flags: boolean[] = new Array(messages.length).fill(false);
	let later = false;
	for (let i = messages.length - 1; i >= 0; i--) {
		flags[i] = later;
		const message = messages[i]!;
		if (message.role === "assistant" && message.parts.some(isQuestionPart)) later = true;
	}
	return flags;
}

/** The roles of a message's parts plus its end (index parts.length), where
 *  the checks on the turn's last step sit. A question the learner just
 *  answered stays outside the groups until the next question starts, in a
 *  later step or a later turn (owner, 2026-12-05); questions posed in the
 *  same step do not fold each other. */
export function runRoles(parts: readonly LhViewPart[], ctx: RunContext): RunRole[] {
	const roles = [...parts.map((part, index) => runRole(part, index, ctx)), boundaryRole(parts.length, ctx)];
	let laterStep = ctx.laterQuestion;
	let thisStep = false;
	for (let index = parts.length - 1; index >= 0; index--) {
		const part = parts[index]!;
		if (roles[index] === "question" && !laterStep) roles[index] = "break";
		if (isQuestionPart(part)) thisStep = true;
		if (part.type === "step-start") { laterStep ||= thisStep; thisStep = false; }
	}
	return roles;
}

export type TranscriptRow =
	| { kind: "part"; index: number }
	| { kind: "group"; indices: number[] };

/** Split the rows into single rows and groups. A group spans its first
 *  member to its last; glue after the last member stays outside (a
 *  hairline before the prose that follows). */
export function groupToolRuns(roles: readonly RunRole[]): TranscriptRow[] {
	const rows: TranscriptRow[] = [];
	let run: number[] = [];
	const flush = () => {
		if (run.length === 0) return;
		let last = run.length - 1;
		while (roles[run[last]!] === "glue") last--;
		rows.push({ kind: "group", indices: run.slice(0, last + 1) });
		for (const index of run.slice(last + 1)) rows.push({ kind: "part", index });
		run = [];
	};
	roles.forEach((role, index) => {
		if (role === "break") {
			flush();
			rows.push({ kind: "part", index });
		} else if (role === "glue" && run.length === 0) {
			rows.push({ kind: "part", index });
		} else {
			run.push(index);
		}
	});
	flush();
	return rows;
}

/** One row of a group as the summary reads it. */
export interface RunItem {
	role: RunRole;
	part?: LhViewPart;
	checks?: readonly RunCheck[];
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const times = (n: number) => (n === 1 ? "" : ` ${n} times`);

function toolPhrase(tool: string, n: number): string {
	switch (tool) {
		case "read": return `read ${n} ${plural(n, "file", "files")}`;
		case "ls": return `listed ${n} ${plural(n, "directory", "directories")}`;
		case "find": return `ran ${n} ${plural(n, "file search", "file searches")}`;
		case "grep": return `ran ${n} ${plural(n, "content search", "content searches")}`;
		case "memory_read": return `read memory${times(n)}`;
		case "list_sessions": return `listed sessions${times(n)}`;
		case "list_propositions": return `checked ${n} ${plural(n, "session", "sessions")}`;
		default: return `used ${tool}${times(n)}`;
	}
}

function strandCount(part: LhViewPart): number {
	const strands = (part.input as { assessment?: { strands?: unknown } } | undefined)?.assessment?.strands;
	return Array.isArray(strands) ? strands.length : 0;
}

/** The collapsed row's words: one phrase per kind in order of first use;
 *  past the third, "and N more actions" (N = the rows behind the hidden
 *  phrases). `skipLast`: the last row is still being written (the live
 *  label names it), so it is not counted. */
export function runSummary(items: readonly RunItem[], skipLast = false): string {
	const tally = new Map<string, { count: number; rows: number; phrase: (count: number) => string }>();
	const verdicts = new Map<Verdict, number>();
	const add = (key: string, phrase: (count: number) => string, count = 1, rows = count) => {
		const entry = tally.get(key) ?? { count: 0, rows: 0, phrase };
		entry.count += count;
		entry.rows += rows;
		tally.set(key, entry);
	};
	const counted = skipLast ? items.slice(0, -1) : items;
	for (const { role, part, checks } of counted) {
		if (part?.state === "input-streaming") continue;
		const tool = part?.type.startsWith("tool-") ? part.type.slice("tool-".length) : "";
		switch (role) {
			case "thinking": add("thinking", (n) => `thought${times(n)}`); break;
			case "retry": add("retry", (n) => `retried ${n === 1 ? "once" : `${n} times`}`); break;
			case "tool": add(`tool:${tool}`, (n) => toolPhrase(tool, n)); break;
			case "plan":
				// The diagram is the plan; its plan_init call says nothing more.
				if (part?.type === "data-plan-block") add("plan", (n) => `proposed ${n === 1 ? "a plan" : `${n} plans`}`);
				break;
			case "assessment": {
				const strands = part ? strandCount(part) : 0;
				add("assessment", (n) => n === 0 ? "assessed" : `assessed ${n} ${plural(n, "strand", "strands")}`, strands, 1);
				break;
			}
			case "question": {
				const verdict = part ? answerVerdict(part.output) : null;
				if (verdict) verdicts.set(verdict, (verdicts.get(verdict) ?? 0) + 1);
				add("question", (n) => {
					const counts = VERDICTS.filter((v) => verdicts.has(v)).map((v) => `${verdicts.get(v)} ${v}`);
					const words = n === 1 && counts.length === 1 ? VERDICTS.find((v) => verdicts.has(v))! : counts.join(", ");
					return `asked ${n} ${plural(n, "question", "questions")}${words ? ` (${words})` : ""}`;
				});
				break;
			}
			case "dispatch": {
				const label = DISPATCH_LABELS[tool] ?? tool;
				add(`dispatch:${label}`, (n) => `dispatched ${label}${times(n)}`);
				break;
			}
			case "check": {
				const findings = (checks ?? []).flatMap((check) => check.findings);
				const fixed = findings.filter((finding) => finding.status === "fixed" || finding.status === "corrected").length;
				const later = findings.filter((finding) => finding.status === "next-turn").length;
				if (fixed > 0) add("fixed", (n) => `fixed ${n} ${plural(n, "issue", "issues")}`, fixed);
				if (later > 0) add("next-turn", (n) => `left ${n} for next turn`, later);
				break;
			}
		}
	}
	// The question tally is always shown, even past the third phrase.
	const question = tally.get("question");
	const entries = [...tally.values()];
	const visible = entries.filter((entry, index) => index < 3 || entry === question);
	const shown = visible.map((entry) => entry.phrase(entry.count));
	const hidden = entries.filter((entry) => !visible.includes(entry)).reduce((sum, entry) => sum + entry.rows, 0);
	const text = hidden > 0 ? `${shown.join(", ")}, and ${hidden} more ${plural(hidden, "action", "actions")}` : shown.join(", ");
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** How the learner did on one question, in the card badge's own words. */
export type Verdict = "correct" | "incorrect" | "didn't know" | "showed answer" | "paused" | "dismissed";
const VERDICTS: readonly Verdict[] = ["correct", "incorrect", "didn't know", "showed answer", "paused", "dismissed"];

/** AnsweredCard's verdict: null for an ungraded ask/explain answer. */
export function answerVerdict(output: unknown): Verdict | null {
	if (!output || typeof output !== "object") return null;
	const answer = output as { kind?: string; correct?: unknown; dontKnow?: boolean; dismissed?: boolean; aside?: unknown; assist?: { gaveUp?: boolean } };
	if (answer.dismissed) return "dismissed";
	if (answer.aside) return "paused";
	if (answer.assist?.gaveUp === true) return "showed answer";
	const graded = answer.kind === "quiz" || (answer.kind === "explain" && typeof answer.correct === "boolean");
	if (!graded) return null;
	if (answer.dontKnow) return "didn't know";
	return answer.correct ? "correct" : "incorrect";
}

/** What a group still being written is doing: its last row while that row
 *  is the turn's streaming tail. */
export function runLiveLabel(last: LhViewPart | undefined): string | null {
	if (!last) return null;
	if (last.type === "reasoning") return "Thinking…";
	if (last.type.startsWith("tool-") && last.state === "input-streaming") return toolActivityLabel(last.type.slice("tool-".length));
	return null;
}

/** PluginToolRenderer's dispatch rule: an accepted background call shows
 *  the dispatch card, from the jobs feed or the native ACK details. */
export function pluginCallDispatched(part: LhViewPart, jobs: readonly { kind: string; toolCallId?: string }[]): boolean {
	const details = part.result?.details as { jobId?: unknown; dispatched?: unknown } | null | undefined;
	return !part.background && part.state === "output-available" && !part.result?.isError && (
		jobs.some((job) => job.kind === "plugin" && job.toolCallId === part.toolCallId) ||
		(details !== null && typeof details === "object" && typeof details.jobId === "string" && details.dispatched === true)
	);
}
