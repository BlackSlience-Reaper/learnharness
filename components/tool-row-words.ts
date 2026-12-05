/**
 * How a quiet tool call reads in the teacher's fold group (owner,
 * 2026-12-05: "like Claude"): a verb, then what it acted on — "Read
 * notes.md", "Searched ripple" — present tense while it runs. The tool
 * row (artifacts/tool-call-card.tsx) and the group's live header
 * (tool-run-groups.ts runLiveLabel) both say it this way.
 */

export interface ToolRowWords {
	verb: string;
	/** What the call acted on, shown as given; empty when it names nothing. */
	target: string;
}

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** [past, present] verbs per tool. */
const VERBS: Readonly<Record<string, readonly [string, string]>> = {
	read: ["Read", "Reading"],
	ls: ["Listed", "Listing"],
	find: ["Searched files", "Searching files"],
	grep: ["Searched", "Searching"],
	memory_read: ["Read memory", "Reading memory"],
	list_sessions: ["Listed sessions", "Listing sessions"],
	list_propositions: ["Checked session", "Checking session"],
	show_image: ["Showed image", "Showing image"],
};

/** Whether the tool has row words of its own (else it is "Used <tool>"). */
export function hasToolRowWords(tool: string): boolean {
	return Object.hasOwn(VERBS, tool);
}

/** The verb and target for one call. `running`: present tense. */
export function toolRowWords(tool: string, input: unknown, running: boolean): ToolRowWords {
	const inp = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
	const verbs = VERBS[tool] ?? [`Used ${tool}`, `Using ${tool}`];
	const verb = verbs[running ? 1 : 0];
	switch (tool) {
		case "read": case "ls": case "show_image": return { verb, target: str(inp.path) || "~" };
		case "find": case "grep": return { verb, target: str(inp.pattern) };
		case "memory_read": return { verb, target: str(inp.topic) || "index" };
		case "list_propositions": return { verb, target: str(inp.session) };
		default: return { verb, target: "" };
	}
}
