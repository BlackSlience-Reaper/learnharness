/**
 * TRANSCRIPT REFERENCES (owner, 2026-12-05): the teacher points the learner
 * back at something it sent much earlier — a demo, a figure, a shown image,
 * an answered question — with an ordinary markdown link whose target is a
 * short label: `[the bridge rectifier demo](#demo-2)`. The transcript turns
 * the link into a chip that opens a copy of the item at the end of the
 * message, so the learner never scrolls back.
 *
 * Labels are derived, never stored: each kind is numbered from 1 in record
 * order, so the wire (what the model reads beside each item) and the
 * transcript (what a link resolves to) agree by construction, and old
 * sessions get labels too. Only items that render as the finished thing
 * count: a demo or figure that failed to build, a failed show_image and an
 * unanswered question get none. A rebuilt demo is a new delivery with a new
 * label.
 */

import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type { LhMarkerMessage, LhMessage } from "./native-messages.ts";
import { QUESTION_TOOLS } from "./pending.ts";

export type TranscriptRefKind = "demo" | "figure" | "image" | "question";

export interface TranscriptRef {
	/** "demo-2", "figure-1", "image-1", "question-4". */
	label: string;
	kind: TranscriptRefKind;
	/** demo / figure: the delivery marker's id (also its view message id).
	 *  image / question: the tool call the result answers. */
	key: string;
}

const LABEL = /^(demo|figure|image|question)-([1-9]\d{0,5})$/;
const HREF = /^#((?:demo|figure|image|question)-[1-9]\d{0,5})$/;

/** The label a link points at, or null for any other href. */
export function refLabelOfHref(href: unknown): string | null {
	if (typeof href !== "string") return null;
	return HREF.exec(href)?.[1] ?? null;
}

export function isRefLabel(label: string): boolean {
	return LABEL.test(label);
}

/** Every reference link's label in a text, in order, each once. Links
 *  inside code are not links, but a label that resolves nowhere is
 *  harmless, so a plain scan is enough to order the opened copies. */
export function refLabelsInText(text: string): string[] {
	const seen = new Set<string>();
	for (const match of text.matchAll(/\]\(#((?:demo|figure|image|question)-[1-9]\d{0,5})\)/g)) seen.add(match[1]!);
	return [...seen];
}

function deliveredArtifactKind(marker: LhMarkerMessage): "demo" | "figure" | null {
	if (marker.customType !== "subagent-steer") return null;
	const details = marker.details as { kind?: unknown; result?: { html?: unknown; svg?: unknown } } | null | undefined;
	const result = details?.result;
	if (details?.kind === "demo") return typeof result?.html === "string" && result.html.length > 0 ? "demo" : null;
	if (details?.kind === "visual") return typeof result?.svg === "string" && result.svg.length > 0 ? "figure" : null;
	return null;
}

function resultKind(result: ToolResultMessage): "image" | "question" | null {
	if (result.isError || result.details == null) return null;
	if (result.toolName === "show_image") return "image";
	return (QUESTION_TOOLS as readonly string[]).includes(result.toolName) ? "question" : null;
}

const cache = new WeakMap<readonly LhMessage[], TranscriptRef[]>();

/** Every referenceable item in the record, labelled, in record order. */
export function transcriptRefsOf(messages: readonly LhMessage[]): TranscriptRef[] {
	const cached = cache.get(messages);
	if (cached) return cached;
	const counts: Record<TranscriptRefKind, number> = { demo: 0, figure: 0, image: 0, question: 0 };
	const seen = new Set<string>();
	const refs: TranscriptRef[] = [];
	const add = (kind: TranscriptRefKind, key: string) => {
		const id = `${kind}:${key}`;
		if (seen.has(id)) return;
		seen.add(id);
		refs.push({ label: `${kind}-${++counts[kind]}`, kind, key });
	};
	for (const message of messages) {
		const role = (message as { role?: string }).role;
		if (role === "custom") {
			const kind = deliveredArtifactKind(message as LhMarkerMessage);
			if (kind) add(kind, message.id);
		} else if (role === "toolResult") {
			const result = message as LhMessage & ToolResultMessage;
			const kind = resultKind(result);
			if (kind) add(kind, result.toolCallId);
		}
	}
	cache.set(messages, refs);
	return refs;
}

/** The label of the item a record message delivers, if it is one. */
export function refLabelOfMessage(messages: readonly LhMessage[], message: LhMessage): string | null {
	const role = (message as { role?: string }).role;
	let key: string | null = null;
	if (role === "custom" && deliveredArtifactKind(message as LhMarkerMessage)) key = message.id;
	else if (role === "toolResult" && resultKind(message as LhMessage & ToolResultMessage)) key = (message as ToolResultMessage).toolCallId;
	if (key === null) return null;
	return transcriptRefsOf(messages).find((ref) => ref.key === key)?.label ?? null;
}

const NOUN: Record<TranscriptRefKind, string> = { demo: "demo", figure: "figure", image: "image", question: "question" };

/** The model-facing line beside a labelled item. */
export function refLabelNote(label: string): string {
	const kind = LABEL.exec(label)?.[1] as TranscriptRefKind | undefined;
	return `Reference label: ${label}. To point the learner back to this ${NOUN[kind ?? "demo"]} later, link it in your text as [words](#${label}).`;
}
