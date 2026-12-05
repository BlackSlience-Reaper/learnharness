"use client";

import { useState } from "react";
import { ClipboardCheckIcon } from "lucide-react";
import { ASSISTANT_REPAIR_LIMIT, type AssistantCheckView, type AssistantFindingView, type AssistantSeverity } from "@/src/core";
import { MessageResponse } from "@/components/ai-elements/message";
import { MarkdownDisplayOnlyContext } from "@/components/md-blocks";
import { RenderFailureContext } from "@/components/render-failure-report";
import { FigureCommentContext } from "@/components/figure-comment";

/**
 * The teaching assistant's card: what it found when it checked a teacher
 * turn, shown under that turn. Never a message bubble.
 *
 * Each finding is a row in its severity's color (owner, 2026-12-05):
 *   error (red): redone at once, automatically;
 *   warning (amber): Redo now or Dismiss;
 *   tip (blue): Redo now, Redo next turn or Dismiss.
 * A redo is a note to the teacher, or, with a question open, a correction
 * made in place; the row says where it stands. The learner's own comment on
 * a figure (Fix) is a row of its own, labelled as theirs, redone at once.
 */

const SEVERITY: Record<AssistantSeverity, { label: string; color: string }> = {
	error: { label: "Error", color: "var(--lh-error)" },
	warning: { label: "Warning", color: "var(--lh-warning)" },
	tip: { label: "Tip", color: "var(--lh-info)" },
};

/** The learner's own comment takes the severity's place. */
const COMMENT_LABEL = { label: "Your comment", color: "var(--muted-foreground)" };

const CATEGORY: Record<AssistantFindingView["category"], string> = {
	render: "Did not render",
	presentation: "Display",
	content: "Content",
	comment: "Figure",
};

const MANUAL_LINE: Record<NonNullable<AssistantCheckView["manual"]>, string> = {
	limit: `Still not displaying after ${ASSISTANT_REPAIR_LIMIT} automatic attempts.`,
	"background-off": "Automatic fixes are off for this connection.",
};

const STATUS_LINE: Partial<Record<AssistantFindingView["status"], string>> = {
	fixing: "Fixing…",
	fixed: "The teacher was asked to redo this.",
	"next-turn": "Will be fixed in the teacher's next turn.",
	corrected: "Corrected in place.",
	unchanged: "The teacher checked and changed nothing.",
	failed: "Couldn't fix this in place.",
};

const button = "rounded-md border border-border px-2 py-1 font-ui text-xs font-medium hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50";

function Finding({ finding, onRedo, onDismiss }: {
	finding: AssistantFindingView;
	onRedo: (when: "now" | "next-turn") => Promise<void>;
	onDismiss: () => Promise<void>;
}) {
	const [busy, setBusy] = useState(false);
	const [showOriginal, setShowOriginal] = useState(false);
	const severity = finding.category === "comment" ? COMMENT_LABEL : SEVERITY[finding.severity];
	const act = (work: () => Promise<void>) => () => {
		setBusy(true);
		void work().finally(() => setBusy(false));
	};
	const { status } = finding;
	// "unchanged" keeps the choices "failed" had: the learner may still disagree.
	const retryable = status === "open" || status === "failed" || status === "unchanged";
	const canRedo = retryable || (finding.severity === "tip" && status === "next-turn");
	const canRedoNextTurn = finding.severity === "tip" && retryable;
	const canDismiss = status !== "fixing";
	const statusLine = STATUS_LINE[status];
	return (
		<li data-testid="assistant-check-finding" data-severity={finding.severity} data-status={status}
			className="min-w-0 border-l-2 pl-3" style={{ borderColor: severity.color }}>
			<div className="flex items-center gap-2 font-ui text-xs">
				<span className="font-semibold uppercase tracking-wide" style={{ color: severity.color }}>{severity.label}</span>
				<span className="text-muted-foreground">{CATEGORY[finding.category]}</span>
			</div>
			{finding.category === "render"
				? <p className="mt-0.5 break-words">{finding.summary}</p>
				: <div className="mt-0.5 break-words"><MessageResponse>{finding.summary}</MessageResponse></div>}
			<details className="mt-0.5">
				<summary className="cursor-pointer select-none font-ui text-xs text-muted-foreground">Details</summary>
				{/* A render diagnosis quotes TeX errors and source, where a stray `$`
				    would pair up as math: plain text. The rest is prose with
				    formulas: markdown, but quoted source stays source (nothing in a
				    card compiles or reports). */}
				{finding.category === "render"
					? <p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">{finding.detail}</p>
					: <div className="mt-1 text-sm text-muted-foreground"><MessageResponse>{finding.detail}</MessageResponse></div>}
			</details>
			{statusLine && (
				<p data-testid="assistant-check-status" className="mt-1 font-ui text-xs text-muted-foreground">
					{statusLine}
					{finding.reason && <> <span data-testid="assistant-check-reason">{finding.reason}</span></>}
					{finding.optionsChanged && " The question's options changed, so choose again."}
					{finding.edits && finding.edits.length > 0 && (
						<button type="button" className="ml-2 underline underline-offset-2 hover:text-foreground" onClick={() => setShowOriginal((shown) => !shown)}>
							{showOriginal ? "Hide original" : "Show original"}
						</button>
					)}
				</p>
			)}
			{showOriginal && finding.edits && (
				<ul data-testid="assistant-check-original" className="mt-1 space-y-1.5 text-xs">
					{finding.edits.map((edit, index) => (
						<li key={index} className="space-y-0.5">
							<p className="whitespace-pre-wrap break-words text-muted-foreground line-through">{edit.original}</p>
							<p className="whitespace-pre-wrap break-words">{edit.replacement}</p>
						</li>
					))}
				</ul>
			)}
			{(canRedo || canDismiss) && (
				<div className="mt-1.5 flex flex-wrap items-center gap-2">
					{canRedo && (
						<button type="button" data-testid="assistant-check-redo" className={button} disabled={busy} onClick={act(() => onRedo("now"))}>
							Redo now
						</button>
					)}
					{canRedoNextTurn && (
						<button type="button" data-testid="assistant-check-redo-next" className={button} disabled={busy} onClick={act(() => onRedo("next-turn"))}>
							Redo next turn
						</button>
					)}
					{canDismiss && (
						<button type="button" data-testid="assistant-check-dismiss" className={`${button} border-transparent text-muted-foreground`} disabled={busy} onClick={act(onDismiss)}>
							Dismiss
						</button>
					)}
				</div>
			)}
		</li>
	);
}

export function AssistantCheckCard({ check, onRedo, onDismiss }: {
	check: AssistantCheckView;
	onRedo: (finding: AssistantFindingView, when: "now" | "next-turn") => Promise<void>;
	onDismiss: (finding: AssistantFindingView) => Promise<void>;
}) {
	const waitingErrors = check.manual && check.findings.some((finding) => finding.severity === "error" && finding.status === "open");
	return (
		<RenderFailureContext.Provider value={null}>
		<FigureCommentContext.Provider value={null}>
		<MarkdownDisplayOnlyContext.Provider value={true}>
		<div data-testid="assistant-check-card" data-check-id={check.id} className="my-3 space-y-3 rounded-xl border bg-card p-4 text-sm">
			<div className="flex items-center gap-2 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<ClipboardCheckIcon aria-hidden className="size-3.5" />
				<span>Teaching assistant</span>
			</div>
			<ul className="space-y-3">
				{check.findings.map((finding) => (
					<Finding key={finding.index} finding={finding}
						onRedo={(when) => onRedo(finding, when)} onDismiss={() => onDismiss(finding)} />
				))}
			</ul>
			{waitingErrors && check.manual && (
				<p data-testid="assistant-check-manual" className="font-ui text-xs text-muted-foreground">{MANUAL_LINE[check.manual]}</p>
			)}
		</div>
		</MarkdownDisplayOnlyContext.Provider>
		</FigureCommentContext.Provider>
		</RenderFailureContext.Provider>
	);
}
