"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AssistantCheckView } from "@/src/core";
import { useServerEvent, useServerResync } from "./server-events";

/**
 * The teaching assistant's cards for one session: what it found when it
 * checked the teacher's turns. Notify-then-fetch, like the question helper:
 * the server announces `assistant-checks-changed` and the list is read again
 * from GET /api/chats/:id/assistant-checks.
 */
export interface AssistantChecksView {
	checks: readonly AssistantCheckView[];
	/** Hide one finding. Resolves false when the server refused (its redo is on its way). */
	dismiss(id: string, finding: number): Promise<boolean>;
	/** Redo one finding. `send`: nothing automatic may carry it, so the
	 *  caller sends it as the learner's own message. */
	redo(id: string, finding: number, when: "now" | "next-turn"): Promise<"ok" | "send" | "failed">;
	/** The learner's comment on a figure, with Fix. `send` as for redo. */
	comment(input: FigureCommentInput): Promise<"ok" | "send" | "failed">;
}

export interface FigureCommentInput {
	messageId: string;
	comment: string;
	figure: { language: string; source: string; location: string };
}

async function postComment(chatId: string, input: FigureCommentInput): Promise<"ok" | "send" | "failed"> {
	try {
		const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/assistant-checks`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ op: "comment", ...input }),
		});
		if (!res.ok) return "failed";
		const body = (await res.json().catch(() => ({}))) as { send?: boolean };
		return body.send ? "send" : "ok";
	} catch { return "failed"; }
}

async function readChecks(chatId: string): Promise<AssistantCheckView[] | null> {
	try {
		const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/assistant-checks`);
		if (!res.ok) return null;
		return ((await res.json()) as { checks?: AssistantCheckView[] }).checks ?? [];
	} catch { return null; }
}

async function postOp(chatId: string, op: "dismiss" | "redo-now" | "redo-next-turn", id: string, finding: number): Promise<{ ok: boolean; send?: boolean }> {
	try {
		const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/assistant-checks`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ op, id, finding }),
		});
		if (!res.ok) return { ok: false };
		const body = (await res.json().catch(() => ({}))) as { send?: boolean };
		return { ok: true, ...(body.send ? { send: true } : {}) };
	} catch { return { ok: false }; }
}

export function useAssistantChecks(chatId: string): AssistantChecksView {
	const [state, setState] = useState<{ chatId: string; checks: AssistantCheckView[] }>({ chatId, checks: [] });
	const current = useRef(chatId);
	current.current = chatId;

	const refresh = useCallback(async () => {
		const asked = current.current;
		const checks = await readChecks(asked);
		if (checks && current.current === asked) setState({ chatId: asked, checks });
	}, []);

	useEffect(() => { void refresh(); }, [chatId, refresh]);
	useServerEvent("assistant-checks-changed", (event) => { if (event.chatId === current.current) void refresh(); });
	useServerResync(() => { void refresh(); });

	const dismiss = useCallback(async (id: string, finding: number) => {
		const result = await postOp(current.current, "dismiss", id, finding);
		void refresh();
		return result.ok;
	}, [refresh]);
	const redo = useCallback(async (id: string, finding: number, when: "now" | "next-turn") => {
		const result = await postOp(current.current, when === "now" ? "redo-now" : "redo-next-turn", id, finding);
		void refresh();
		return !result.ok ? "failed" as const : result.send ? "send" as const : "ok" as const;
	}, [refresh]);

	const comment = useCallback(async (input: FigureCommentInput) => {
		const result = await postComment(current.current, input);
		void refresh();
		return result;
	}, [refresh]);

	// Another session's cards never show while this one's are being read.
	return { checks: state.chatId === chatId ? state.checks : [], dismiss, redo, comment };
}
