"use client";

import { Fragment, useContext, useEffect, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { JobsContext } from "@/components/jobs-context";
import { usePlugins } from "@/components/plugins";
import { reservedToolRendererNames } from "@/components/plugin-renderers";
import type { LhViewPart } from "@/src/core";
import { InToolRunGroupContext } from "@/components/thinking-preview";
import { displayOrder, formatElapsed, groupToolRuns, pluginCallDispatched, runLiveLabel, runMessageId, runRoles, runSummary, runThoughtMs, type RunCheck, type RunContext } from "@/components/tool-run-groups";

/** The time since `since` (ms), ticking each second. */
function Elapsed({ since }: { since: number }) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	return <span data-testid="tool-run-elapsed" className="shrink-0 tabular-nums">{formatElapsed(now - since)}</span>;
}

/** One collapsed group: the summary row; open, the rows as they render on
 *  their own, in one rounded box with a hairline between rows, like
 *  Claude's (owner, 2026-12-05). Always starts collapsed. While it is the
 *  turn's live tail the header says what is happening now and for how long
 *  ("Reading notes.md 1m 12s"); once done, the summary. */
export function ToolRunGroup({ summary, liveLabel, startedAt, autoOpen = false, children }: {
	summary: string;
	liveLabel: string | null;
	/** When the group's first step started (ms): the live timer counts from it. */
	startedAt?: number;
	/** It holds the answer the learner just gave (owner, 2026-12-05: in a run
	 *  of questions the answered one opens, to see whether it was right). It
	 *  opens once when this turns true; closing it stays the learner's call. */
	autoOpen?: boolean;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(autoOpen);
	useEffect(() => { if (autoOpen) setOpen(true); }, [autoOpen]);
	return (
		<div data-testid="tool-run-group" className="my-1 w-full max-w-3xl">
			<button
				type="button"
				aria-expanded={open}
				onClick={(event) => { setOpen((v) => !v); blurAfterPointerClick(event); }}
				className="flex w-full min-w-0 cursor-pointer select-none items-center gap-2 text-left text-sm text-muted-foreground transition-colors hover:text-foreground"
			>
				{liveLabel ? <>
					<BrailleSpinner label={liveLabel} />
					{/* A slow, narrow shimmer (owner, 2026-12-05: the fast wide one was too strong). */}
					<Shimmer duration={3} spread={0.4} className="min-w-0 truncate text-sm">{liveLabel}</Shimmer>
					{startedAt !== undefined && <Elapsed since={startedAt} />}
				</> : summary && <span data-testid="tool-run-summary" className="truncate">{summary}</span>}
				<ChevronRight aria-hidden className={`size-3 shrink-0 opacity-50 transition-transform ${open ? "rotate-90" : ""}`} />
			</button>
			{/* A row that renders nothing is an empty wrapper: hidden, and no
			    hairline for it (only a shown row after a shown row gets one). */}
			{open && (
				<div data-testid="tool-run-rows" className="mt-2 overflow-hidden rounded-xl border border-border [&>:not(:empty)~:not(:empty)]:border-t [&>:not(:empty)~:not(:empty)]:border-border">
					<InToolRunGroupContext.Provider value={true}>{children}</InToolRunGroupContext.Provider>
				</div>
			)}
		</div>
	);
}

/** A teacher message's rows with its working runs folded into groups.
 *  `rows` is chat.tsx's own rendering of each part, index-aligned with
 *  `parts`; `renderChecks` draws the teaching-assistant checks placed at a
 *  boundary (parts.length: the turn's end). */
export function ToolRunRows({ parts, rows, live, stepTime, stepCarries, sideOnly, checksAt, renderChecks, malformed, laterQuestion }: {
	parts: readonly LhViewPart[];
	rows: readonly ReactNode[];
	/** This message is the turn still streaming. */
	live: boolean;
	/** A saved message's step: when it started and, once done, how long it took (ms). */
	stepTime?: (messageId: string) => { startedAt: number; durationMs?: number } | undefined;
	stepCarries: RunContext["stepCarries"];
	sideOnly?: RunContext["sideOnly"];
	checksAt: (index: number) => readonly RunCheck[] | undefined;
	renderChecks: (index: number) => ReactNode;
	malformed: RunContext["malformed"];
	/** A later turn has started a question (laterQuestionFlags). */
	laterQuestion: boolean;
}) {
	const { snapshot } = usePlugins();
	const jobs = useContext(JobsContext);
	const ctx: RunContext = {
		reserved: new Set(reservedToolRendererNames()),
		customRenderers: new Set(snapshot.toolRenderers.map((entry) => entry.renderer.toolName)),
		dispatched: (part) => pluginCallDispatched(part, jobs),
		stepCarries, sideOnly, checksAt, malformed, laterQuestion, live,
	};
	const roles = runRoles(parts, ctx);
	// The newest answered question folded into a group (live turns only).
	const newestAnswer = roles.lastIndexOf("question");
	const end = parts.length;
	// Outside a group: the part as chat renders it; the turn's end is its checks.
	const single = (index: number) => index === end
		? <Fragment key="end-checks">{renderChecks(end)}</Fragment>
		: rows[index];
	return <>{groupToolRuns(roles, displayOrder(parts, roles)).map((row) => {
		if (row.kind === "part") return single(row.index);
		const lastIndex = row.indices[row.indices.length - 1]!;
		const liveLabel = live && lastIndex === end - 1 ? runLiveLabel(parts[lastIndex]) : null;
		const firstMessage = liveLabel !== null ? runMessageId(parts, row.indices[0]!) : undefined;
		const autoOpen = live && newestAnswer !== -1 && row.indices.includes(newestAnswer);
		const items = row.indices.map((index) => ({
			role: roles[index]!, part: parts[index], checks: roles[index] === "check" ? checksAt(index) : undefined,
		}));
		return (
			<ToolRunGroup key={`run-${row.indices[0]}`} liveLabel={liveLabel} autoOpen={autoOpen}
				summary={runSummary(items, liveLabel !== null, runThoughtMs(parts, row.indices, (id) => stepTime?.(id)?.durationMs))}
				startedAt={firstMessage ? stepTime?.(firstMessage)?.startedAt : undefined}>
				{row.indices.map((index) => {
					// A boundary inside a group is just its checks: the step
					// hairlines go, the rows stack as one list.
					const content = index === end || parts[index]!.type === "step-start"
						? (roles[index] === "check" ? renderChecks(index) : null)
						: rows[index];
					// Each row in its own padded cell; its own outer margins go.
					return content == null ? null : <div key={`row-${index}`} className="px-3 py-2 empty:hidden *:my-0">{content}</div>;
				})}
			</ToolRunGroup>
		);
	})}</>;
}
