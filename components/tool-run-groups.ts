/**
 * Tool-call groups in the teacher's turn (owner, 2026-12-05): a run of
 * quiet rows — the plain tool rows, Agent's thinking rows, Retrying…
 * lines and the plain step hairlines between them — folds into ONE
 * collapsed summary row, the way Claude Code's desktop app shows
 * "Ran 2 commands, created chat-edit.cjs". Anything the learner reads
 * (prose, a card, a check, a side-chat entry, a divider) breaks the run.
 * A run with no tool call in it renders as before.
 *
 * Pure: chat.tsx renders the rows, tool-run-group.tsx draws the group.
 */

import { toolActivityLabel } from "@/src/core";
import type { LhViewPart } from "@/src/core";

/** Built-in tools whose transcript row is the plain one-line tool card. */
export const QUIET_TOOLS: ReadonlySet<string> = new Set([
	"read", "ls", "find", "grep", "list_sessions", "list_propositions", "memory_read",
]);

/** member rows open, extend and close a run; glue rows ride inside one
 *  (an empty text part, a plain step boundary); break rows end it. */
export type RunRole = "tool" | "thinking" | "retry" | "glue" | "break";

export interface RunContext {
	/** Tool names with a built-in or reserved presentation (cards, questions, plan_init). */
	reserved: ReadonlySet<string>;
	/** Plugin tool names with their own renderer. */
	customRenderers: ReadonlySet<string>;
	/** A plugin call shown as the dispatch card. */
	dispatched: (part: LhViewPart) => boolean;
	/** The step boundary at this index shows something: assistant checks, a
	 *  side-chat entry, the teach divider. */
	stepCarries: (index: number) => boolean;
}

/** chat.tsx's own rule: a tool call that errored back to the agent shows
 *  as a Retrying… line; an abort stays silent. */
export function isRetryPart(part: LhViewPart): boolean {
	return part.state === "output-error" && part.type.startsWith("tool-") && part.errorText !== "Operation aborted";
}

export function runRole(part: LhViewPart, index: number, ctx: RunContext): RunRole {
	if (part.pluginProblem || part.pluginQuestion) return "break";
	if (isRetryPart(part)) return "retry";
	switch (part.type) {
		case "reasoning":
			// A folded recap is prose the learner already has, not thinking.
			return part.recap === true ? "break" : "thinking";
		case "step-start":
			return ctx.stepCarries(index) ? "break" : "glue";
		case "text":
			return part.text?.trim() ? "break" : "glue";
		case "data-plan-block":
			return "break";
	}
	if (!part.type.startsWith("tool-")) return "glue";
	const tool = part.type.slice("tool-".length);
	if (QUIET_TOOLS.has(tool)) return "tool";
	if (ctx.reserved.has(tool)) return "break";
	// A plugin tool: only its plain fallback row joins.
	if (part.background || ctx.customRenderers.has(tool) || ctx.dispatched(part)) return "break";
	return "tool";
}

export type TranscriptRow =
	| { kind: "part"; index: number }
	| { kind: "group"; indices: number[] };

/** Split a message's parts into single rows and tool-call groups. A group
 *  spans its first member to its last; glue after the last member stays
 *  outside (a hairline before the prose that follows). */
export function groupToolRuns(roles: readonly RunRole[]): TranscriptRow[] {
	const rows: TranscriptRow[] = [];
	let run: number[] = [];
	const flush = () => {
		if (run.length === 0) return;
		let last = run.length - 1;
		while (roles[run[last]!] === "glue") last--;
		const members = run.slice(0, last + 1);
		if (members.some((i) => roles[i] === "tool")) rows.push({ kind: "group", indices: members });
		else for (const index of members) rows.push({ kind: "part", index });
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

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const times = (n: number) => (n === 1 ? "" : ` ${n} times`);

function phrase(tool: string, n: number): string {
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

/** The collapsed row's words: one phrase per tool kind in order of first
 *  use, retries last. A call still running is left out (the live label
 *  says it). */
export function runSummary(parts: readonly LhViewPart[]): string {
	const counts = new Map<string, number>();
	let retries = 0;
	for (const part of parts) {
		if (isRetryPart(part)) { retries++; continue; }
		if (!part.type.startsWith("tool-") || part.state === "input-streaming") continue;
		const tool = part.type.slice("tool-".length);
		counts.set(tool, (counts.get(tool) ?? 0) + 1);
	}
	const phrases = [...counts].map(([tool, n]) => phrase(tool, n));
	if (retries > 0) phrases.push(`${retries} ${plural(retries, "retry", "retries")}`);
	const text = phrases.join(", ");
	return text.charAt(0).toUpperCase() + text.slice(1);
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
