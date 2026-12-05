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

import { QUESTION_TOOLS } from "@/src/core";
import { hasToolRowWords, toolRowWords } from "@/components/tool-row-words";
import { thinkingPreview } from "@/components/thinking-preview";
import type { LhViewPart } from "@/src/core";

/** Built-in tools whose transcript row is the plain one-line tool card. */
export const QUIET_TOOLS: ReadonlySet<string> = new Set([
	"read", "ls", "find", "grep", "list_sessions", "list_propositions", "memory_read",
]);

/** Built-in background dispatches and the name their card shows. */
const DISPATCH_LABELS: Readonly<Record<string, string>> = { research: "research", pdf: "PDF reader" };

/** Member roles fold into a group; glue rides inside one (an empty text
 *  part, a plain step boundary); break ends it. "asking": a question being
 *  written or waiting in the dock (owner, 2026-12-05: it stays in the group). */
export type RunRole = "tool" | "thinking" | "retry" | "plan" | "assessment" | "question" | "asking" | "dispatch" | "check" | "glue" | "break";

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
	/** The step boundary at this index carries only the side-question entry
	 *  (no teach divider): it may fold away between two groups. */
	sideOnly?: (index: number) => boolean;
	/** The teaching-assistant checks placed at this boundary (index = parts.length: the turn's end). */
	checksAt: (index: number) => readonly RunCheck[] | undefined;
	/** A question call shown as the malformed-question retry card. */
	malformed: (part: LhViewPart) => boolean;
	/** A later turn has started a question: every answered question here may fold. */
	laterQuestion: boolean;
	/** This message is the turn still streaming (its last part may be the
	 *  group's live tail: a question or a card tool still being written). */
	live?: boolean;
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
		// Unanswered questions live in the dock and render nothing here,
		// but stay in the group (owner, 2026-12-05) until answered.
		return part.state === "output-available" ? "question" : "asking";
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
	// The live tail (owner, 2026-12-05): a card tool still being written
	// rides in the group so its header can say "Drawing"; once the card has
	// something to show, it leaves as before.
	const last = parts.length - 1;
	const tail = parts[last];
	if (ctx.live && tail && isWrittenCard(tail)) roles[last] = "tool";
	// Groups with nothing shown between them merge (owner, 2026-12-05): a
	// boundary that only carries the side-question entry, with group rows
	// on both sides, folds away along with that entry.
	const member = (role: RunRole | undefined) => role !== undefined && role !== "glue" && role !== "break";
	const nearest = (from: number, step: 1 | -1) => {
		let index = from + step;
		while (index >= 0 && index < roles.length && roles[index] === "glue") index += step;
		return roles[index];
	};
	parts.forEach((part, index) => {
		if (part.type !== "step-start" || roles[index] !== "break" || !ctx.sideOnly?.(index)) return;
		if (member(nearest(index, -1)) && member(nearest(index, 1))) roles[index] = boundaryRole(index, ctx);
	});
	return roles;
}

/** Card tools whose card closes the group once it has something to show
 *  (owner, 2026-12-05: "Header until card shows"). */
const CARD_TOOLS: ReadonlySet<string> = new Set(["visual", "demo", "memory_commit", "problem", "conclude", "offer_practice", "show_image"]);

/** A card tool the teacher is still writing. */
function isWrittenCard(part: LhViewPart): boolean {
	return part.state === "input-streaming" && part.type.startsWith("tool-") && CARD_TOOLS.has(part.type.slice("tool-".length));
}

export type TranscriptRow =
	| { kind: "part"; index: number }
	| { kind: "group"; indices: number[] };

/** Split the rows into single rows and groups. A group spans its first
 *  member to its last; glue after the last member stays outside (a
 *  hairline before the prose that follows). */
export function groupToolRuns(roles: readonly RunRole[], order: readonly number[] = roles.map((_, index) => index)): TranscriptRow[] {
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
	order.forEach((index) => {
		const role = roles[index]!;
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

/** The order the rows show in (owner, 2026-12-05: "Thinking moves
 *  down"): when thinking is followed by prose and then a question, the
 *  thinking shows after the prose, right before the question, so the two
 *  fold into one group ("Thought for 30s, asked 1 question"). Only the
 *  thinking directly before the prose moves; boundaries stay in place. A
 *  question the learner just answered (shown on its own) gets the thinking
 *  right above its card. `roles` covers parts plus the turn's end. */
export function displayOrder(parts: readonly LhViewPart[], roles: readonly RunRole[]): number[] {
	const order = roles.map((_, index) => index);
	const isProse = (index: number) => roles[index] === "break" && parts[index]?.type === "text";
	const isQuestion = (index: number) => {
		const part = parts[index];
		if (!part || !isQuestionPart(part)) return false;
		return roles[index] === "asking" || roles[index] === "question" || (roles[index] === "break" && part.state === "output-available");
	};
	const moves: Array<{ thinking: number[]; before: number }> = [];
	let index = 0;
	while (index < parts.length) {
		if (!isProse(index)) { index++; continue; }
		const proseStart = index;
		while (index < parts.length && (isProse(index) || roles[index] === "glue")) index++;
		if (!isQuestion(index)) continue;
		const thinking: number[] = [];
		for (let back = proseStart - 1; back >= 0 && (roles[back] === "thinking" || roles[back] === "glue"); back--) {
			if (roles[back] === "thinking") thinking.unshift(back);
		}
		if (thinking.length > 0) moves.push({ thinking, before: index });
	}
	if (moves.length === 0) return order;
	const moved = new Set(moves.flatMap((move) => move.thinking));
	const ahead = new Map(moves.map((move) => [move.before, move.thinking]));
	return order.flatMap((index) => moved.has(index) ? [] : [...(ahead.get(index) ?? []), index]);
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
export function runSummary(items: readonly RunItem[], skipLast = false, thoughtMs?: number): string {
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
			// "Thought for 2m 34s" (owner, 2026-12-05): the time of the steps
			// that thought; plain "thought" when no step saved its duration.
			case "thinking": add("thinking", (n) => thoughtMs !== undefined ? `thought for ${formatElapsed(thoughtMs)}` : `thought${times(n)}`); break;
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
			// A waiting question counts too (owner, 2026-12-05), with no verdict yet.
			case "asking":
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

/** The live header's short verb for tools without row words (owner,
 *  2026-12-05: "Short verbs only"). */
const LIVE_VERBS: Readonly<Record<string, string>> = {
	plan_init: "Planning",
	probe: "Probing",
	quiz: "Asking", recall: "Asking", explain: "Asking", ask_user_question: "Asking",
	probe_done: "Assessing",
	research: "Researching",
	pdf: "Reading PDF",
	visual: "Drawing",
	demo: "Building demo",
	memory_commit: "Writing memory",
	// Practice (owner, 2026-12-05: "出题也写Asking", every status it can say).
	problem: "Asking",
	conclude: "Grading",
	offer_practice: "Offering practice",
};

/** What a group still being written is doing, for its live header (owner,
 *  2026-12-05: "like Claude"): a thought shows its first line, a tool still
 *  being written or running says what it acts on ("Reading notes.md");
 *  otherwise the teacher is on its way to the next step. */
export function runLiveLabel(last: LhViewPart | undefined): string {
	// The thought's first line as it streams (owner, 2026-12-05); "Thinking"
	// until it has words.
	if (last?.type === "reasoning") return thinkingPreview(typeof last.text === "string" ? last.text : "") || "Thinking";
	if (last && isRetryPart(last)) return "Retrying";
	if (last?.type.startsWith("tool-") && (last.state === "input-streaming" || last.state === "input-available")) {
		const tool = last.type.slice("tool-".length);
		// Any other tool (a plugin's) says "Using <tool>", like its row's "Used <tool>".
		if (!hasToolRowWords(tool)) return LIVE_VERBS[tool] ?? `Using ${tool}`;
		const { verb, target } = toolRowWords(tool, last.input, true);
		return target ? `${verb} ${target}` : verb;
	}
	return "Thinking";
}

/** The saved message the group's first row belongs to: its step's start
 *  time is when the group began. Every message's rows open with a
 *  step-start carrying its id, so looking back always finds one. */
export function runMessageId(parts: readonly LhViewPart[], first: number): string | undefined {
	for (let index = Math.min(first, parts.length - 1); index >= 0; index--) {
		const id = parts[index]?.sourceMessageId;
		if (id) return id;
	}
	return undefined;
}

/** How long the group's thinking took: the summed durations of the saved
 *  steps that hold its thoughts, each step once. Undefined when none of
 *  them saved a duration (older turns, a step still streaming). */
export function runThoughtMs(parts: readonly LhViewPart[], indices: readonly number[], durationOf: (messageId: string) => number | undefined): number | undefined {
	const steps = new Set<string>();
	for (const index of indices) {
		if (parts[index]?.type !== "reasoning") continue;
		const id = runMessageId(parts, index);
		if (id) steps.add(id);
	}
	let total: number | undefined;
	for (const id of steps) {
		const ms = durationOf(id);
		if (ms !== undefined) total = (total ?? 0) + ms;
	}
	return total;
}

/** A timer or duration: 18s, 2m 34s, 1h 3m. */
export function formatElapsed(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
	return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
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
