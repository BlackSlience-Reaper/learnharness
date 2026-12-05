import { createContext } from "react";

/**
 * Claude-style thinking rows (owner, 2026-12-05): inside an opened fold
 * group the teacher's thinking is one muted line, the start of the
 * thought cut off with "…", that unfolds in place into the full text.
 */

/** True for what renders inside a fold group's rows (ToolRunGroup). */
export const InToolRunGroupContext = createContext(false);

/** A line that carries no words of its own: a fence, a display-math delimiter, a rule. */
const BARE_LINE = /^(?:`{3,}.*|~{3,}.*|\$\$|\\\[|\\\]|[-*_]{3,})$/;

/** The one-line preview of a thought: its first line with words, with the
 *  Markdown marks taken off (heading #, quote >, list bullet, **, *, `, $,
 *  math delimiters, link targets). Empty while the thought has no words yet. */
export function thinkingPreview(text: string): string {
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || BARE_LINE.test(line)) continue;
		const plain = line
			.replace(/^#{1,6}\s+/, "")
			.replace(/^(?:>\s*)+/, "")
			.replace(/^(?:[-*+]|\d+[.)])\s+/, "")
			.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
			.replace(/\*\*|__/g, "")
			.replace(/\*(\S(?:[^*]*\S)?)\*/g, "$1")
			.replace(/\\[()[\]]/g, "")
			.replace(/[`$]/g, "")
			.replace(/\s+/g, " ")
			.trim();
		if (plain) return plain;
	}
	return "";
}
