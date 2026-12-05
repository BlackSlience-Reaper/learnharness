"use client";

import { useEffect, useRef, useState } from "react";
import { MessageCircleQuestionIcon } from "lucide-react";
import { CITATION_MAX_TEXT_LENGTH, type TutorCitation } from "@/src/core";
import { MenuShell } from "./menu-shell";
import { useInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { CitationCommentEditor, type CommentEditorCopy } from "./citation-comment-editor";
import { highlightRange } from "./citation-source";
import type { SelectionAction } from "./selection-toolbar";

/** Copy for the question ask box while the question can't take an aside. */
export const ASK_BROKEN_QUESTION_FIRST = "Retry or discard the broken question first";
export const ASK_WAIT_FOR_TEACHER = "Wait for the teacher to finish";
/** The selection Ask while its side chat is still answering. */
export const ASK_WAIT_FOR_SIDE_ANSWER = "Wait for the side answer to finish";

/** The Cite comment field's words, for a question to the teacher. */
const ASK_COPY: CommentEditorCopy = {
	label: "Ask the teacher about this selection",
	description: "Enter to send the question to the teacher; Shift+Enter for a new line; Escape to discard it.",
	placeholder: "Ask the teacher about this…",
	save: "Send",
	tooLong: "Questions can contain up to 8,000 characters.",
	shorten: "Shorten question",
};

/** A selection waiting for its question: the cited text and where it sits. */
export interface AskTarget {
	citation: TutorCitation;
	range: Range;
}

/**
 * The toolbar's Ask button on the teacher's prose. It opens the small ask
 * popover on the selection; on Send the question goes to the side chat of
 * the passage's segment (owner, 2026-12-05), whatever owns the dock.
 */
export function createAskTeacherAction({ chatId, open }: {
	chatId: string;
	open: (target: AskTarget) => void;
}): SelectionAction {
	return {
		id: "ask-teacher",
		label: "Ask",
		ariaLabel: "Ask the teacher about this selection",
		icon: MessageCircleQuestionIcon,
		visible: () => true,
		// The same length rule as Cite.
		disabledLabel: (capture) => capture.selector.text.length > CITATION_MAX_TEXT_LENGTH ? "Shorten selection" : null,
		onSelect: (capture) => {
			open({ citation: { version: 1, chatId, messageId: capture.messageId, ...capture.selector }, range: capture.range.cloneRange() });
			return true;
		},
	};
}

/**
 * The small popover under a selected passage of the teacher's text: Cite's
 * comment field, reused. Enter (or Mod+Enter) sends, Shift+Enter is a
 * newline, Esc (or a click away) closes it and discards what was typed.
 * The passage stays highlighted while the popover is open.
 */
export function AskTeacherPopover({ target, blocked, onSend, onClose }: {
	target: AskTarget;
	/** Why Send is off right now (its side chat is mid-answer), or null. */
	blocked: string | null;
	/** Hand the question to the side chat; true = it took over (the popover closes). */
	onSend: (question: string, target: AskTarget) => Promise<boolean> | boolean;
	onClose: () => void;
}) {
	const controller = useInteractionLayers();
	const rootRef = useRef<HTMLDivElement>(null);
	const anchorRef = useRef<HTMLElement | null>(null);
	const [sending, setSending] = useState(false);
	const container = target.range.commonAncestorContainer;
	anchorRef.current = container.nodeType === 1 ? (container as HTMLElement) : container.parentElement;
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const send = async (question: string) => {
		if (sending || blocked !== null || !question.trim()) return;
		setSending(true);
		const ok = await onSend(question, target);
		setSending(false);
		if (ok) onCloseRef.current();
	};

	useEffect(() => highlightRange("lh-citation-comment", target.range), [target]);
	// A click away discards, like Esc.
	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
			if (isInteractionScopeEligible(rootRef.current, controller)) onCloseRef.current();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [controller]);

	const getAnchorRect = () => {
		const lines = target.range.getClientRects();
		return lines.length > 0 ? lines[lines.length - 1]! : target.range.getBoundingClientRect();
	};
	return (
		<MenuShell testid="ask-teacher-popover" anchorRef={anchorRef} getAnchorRect={getAnchorRect} preferredSide="down" align="right"
			menuClass="w-80 rounded-xl border bg-popover p-2 text-sm shadow-xl" onClose={() => { onCloseRef.current(); return "closed"; }}>
			<div ref={rootRef} role="dialog" aria-label="Ask the teacher about this selection" className="flex flex-col gap-2">
				<blockquote data-testid="ask-teacher-quote" className="line-clamp-3 border-l-2 border-border pl-2 text-xs italic text-muted-foreground">{target.citation.text}</blockquote>
				<CitationCommentEditor
					initial=""
					copy={ASK_COPY}
					requireText
					blocked={blocked}
					onDraftChange={() => {}}
					onSave={(question) => { void send(question); }}
					onCancel={() => onCloseRef.current()}
				/>
			</div>
		</MenuShell>
	);
}
