"use client";

/**
 * QUESTION SETS (owner, 2026-12-05 — "可以连续问好几个"): the teacher may
 * pose several built-in questions in ONE message. The dock then walks them
 * one at a time with a "‹ 2 / 4 ›" switcher; what he enters is kept per
 * question and nothing is sent until "Submit all", which sends the answers
 * in call order (the server takes a set's results in that order and wakes
 * the teacher once, on the last). Numeric questions and challenges keep
 * their helper check, run on Next; once settled that question is locked.
 * Discard skips the shown question only.
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { QUESTION_TOOLS, type ChatInput, type LhViewPart, type PendingQuestion, type QuestionAnswerData } from "@/src/core";

/** One question's state in the set. */
export type SetMemberState = "empty" | "answered" | "skipped" | "locked";

/** What "Submit all" will send for one question. */
export type HeldAnswer =
	| { kind: "answer"; input: Extract<ChatInput, { type: "answer" }>; answer: QuestionAnswerData; locked: boolean }
	| { kind: "skip"; answer: QuestionAnswerData };

/** Where a successful hold moves the dock: another question, or the send. */
export type SetAim = number | "submit";

export function heldState(held: HeldAnswer | undefined): SetMemberState {
	if (!held) return "empty";
	if (held.kind === "skip") return "skipped";
	return held.locked ? "locked" : "answered";
}

/** Every other question is answered or skipped. */
export function othersReady(members: readonly PendingQuestion[], held: ReadonlyMap<string, HeldAnswer>, shownKey: string): boolean {
	return members.every((member) => member.key === shownKey || held.has(member.key));
}

/** Every question is answered or skipped. */
export function allReady(members: readonly PendingQuestion[], held: ReadonlyMap<string, HeldAnswer>): boolean {
	return members.length > 0 && members.every((member) => held.has(member.key));
}

/** Every question was skipped: the set closes silently, as a single
 *  discarded question does (no teacher turn). */
export function allSkipped(members: readonly PendingQuestion[], held: ReadonlyMap<string, HeldAnswer>): boolean {
	return members.length > 0 && members.every((member) => held.get(member.key)?.kind === "skip");
}

/** The set's send plan: each question's event in call order, then whether
 *  the teacher must be asked to continue (the last event was a skip but at
 *  least one real answer went out — a set never ends on a silent stop
 *  unless every question was skipped). */
export function sendPlan(members: readonly PendingQuestion[], held: ReadonlyMap<string, HeldAnswer>): { steps: Array<{ member: PendingQuestion; held: HeldAnswer }>; continueAfter: boolean } {
	const steps = members.flatMap((member) => {
		const entry = held.get(member.key);
		return entry ? [{ member, held: entry }] : [];
	});
	const answered = steps.some((step) => step.held.kind === "answer");
	const last = steps[steps.length - 1];
	return { steps, continueAfter: answered && last?.held.kind === "skip" };
}

/** The question's place in the set it was posed with ("Question 2 of 4"):
 *  the built-in question calls sharing its posing message, in call order.
 *  Null for a question posed alone. */
export function questionSetPosition(parts: readonly LhViewPart[], part: LhViewPart): { index: number; total: number } | null {
	if (!part.sourceMessageId) return null;
	const siblings = parts.filter((p) => p.sourceMessageId === part.sourceMessageId && isBuiltinQuestionPart(p));
	if (siblings.length < 2) return null;
	const index = siblings.findIndex((p) => p === part || (p.toolCallId === part.toolCallId && p.sourceContentIndex === part.sourceContentIndex));
	return index < 0 ? null : { index: index + 1, total: siblings.length };
}

function isBuiltinQuestionPart(part: LhViewPart): boolean {
	return !part.pluginQuestion && part.type.startsWith("tool-") && (QUESTION_TOOLS as readonly string[]).includes(part.type.slice("tool-".length));
}

/** The dock's set state: which question shows and what each holds. Resets
 *  when a different set opens (its posing message changes). */
export function useQuestionSet(members: readonly PendingQuestion[]) {
	const setId = members.length >= 2 ? members[0]!.messageId : null;
	const [state, setState] = useState<{ setId: string | null; shownKey: string | null; held: Map<string, HeldAnswer> }>({ setId, shownKey: null, held: new Map() });
	// A new set: start at its first question with nothing held. Adopted
	// during render so the dock never paints the old set's choice.
	let current = state;
	if (state.setId !== setId) {
		current = { setId, shownKey: null, held: new Map() };
		setState(current);
	}
	const shown = setId === null ? null
		: members.find((member) => member.key === current.shownKey) ?? members[0]!;
	const shownIndex = shown ? members.indexOf(shown) : -1;
	// Where the next successful hold goes; Next aims at the following
	// question, the arrows at theirs, Submit all at the send.
	const aim = useRef<SetAim | null>(null);
	const go = useCallback((index: number) => {
		const target = members[index];
		if (target) setState((prev) => ({ ...prev, shownKey: target.key }));
	}, [members]);
	const hold = useCallback((key: string, held: HeldAnswer) => {
		setState((prev) => {
			const next = new Map(prev.held);
			next.set(key, held);
			return { ...prev, held: next };
		});
	}, []);
	const release = useCallback((key: string) => {
		setState((prev) => {
			const entry = prev.held.get(key);
			if (!entry || (entry.kind === "answer" && entry.locked)) return prev;
			const next = new Map(prev.held);
			next.delete(key);
			return { ...prev, held: next };
		});
	}, []);
	const states = useMemo(() => members.map((member) => heldState(current.held.get(member.key))), [members, current.held]);
	return {
		active: setId !== null,
		setId,
		members,
		shown,
		shownIndex,
		held: current.held,
		states,
		aim,
		go,
		hold,
		release,
	};
}

export type QuestionSetModel = ReturnType<typeof useQuestionSet>;
