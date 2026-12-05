"use client";

import { Fragment, useContext, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { JobsContext } from "@/components/jobs-context";
import { usePlugins } from "@/components/plugins";
import { reservedToolRendererNames } from "@/components/plugin-renderers";
import type { LhViewPart } from "@/src/core";
import { InToolRunGroupContext } from "@/components/thinking-preview";
import { groupToolRuns, pluginCallDispatched, runLiveLabel, runRoles, runSummary, type RunCheck, type RunContext } from "@/components/tool-run-groups";

/** One collapsed group: the summary row; open, the rows as they render on
 *  their own, in one rounded box with a hairline between rows, like
 *  Claude's (owner, 2026-12-05). Always starts collapsed. */
export function ToolRunGroup({ summary, liveLabel, children }: { summary: string; liveLabel: string | null; children: ReactNode }) {
	const [open, setOpen] = useState(false);
	return (
		<div data-testid="tool-run-group" className="my-1 w-full max-w-2xl">
			<button
				type="button"
				aria-expanded={open}
				onClick={(event) => { setOpen((v) => !v); blurAfterPointerClick(event); }}
				className="flex w-full min-w-0 cursor-pointer select-none items-center gap-2 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
			>
				{summary && <span data-testid="tool-run-summary" className="truncate">{summary}</span>}
				{liveLabel && <>
					<BrailleSpinner label={liveLabel} />
					<Shimmer duration={1} className="shrink-0 text-xs">{liveLabel}</Shimmer>
				</>}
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
export function ToolRunRows({ parts, rows, live, stepCarries, checksAt, renderChecks, malformed, laterQuestion }: {
	parts: readonly LhViewPart[];
	rows: readonly ReactNode[];
	/** This message is the turn still streaming. */
	live: boolean;
	stepCarries: RunContext["stepCarries"];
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
		stepCarries, checksAt, malformed, laterQuestion,
	};
	const roles = runRoles(parts, ctx);
	const end = parts.length;
	// Outside a group: the part as chat renders it; the turn's end is its checks.
	const single = (index: number) => index === end
		? <Fragment key="end-checks">{renderChecks(end)}</Fragment>
		: rows[index];
	return <>{groupToolRuns(roles).map((row) => {
		if (row.kind === "part") return single(row.index);
		const lastIndex = row.indices[row.indices.length - 1]!;
		const liveLabel = live && lastIndex === end - 1 ? runLiveLabel(parts[lastIndex]) : null;
		const items = row.indices.map((index) => ({
			role: roles[index]!, part: parts[index], checks: roles[index] === "check" ? checksAt(index) : undefined,
		}));
		return (
			<ToolRunGroup key={`run-${row.indices[0]}`} summary={runSummary(items, liveLabel !== null)} liveLabel={liveLabel}>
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
