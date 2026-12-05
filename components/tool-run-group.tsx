"use client";

import { useContext, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { JobsContext } from "@/components/jobs-context";
import { usePlugins } from "@/components/plugins";
import { reservedToolRendererNames } from "@/components/plugin-renderers";
import type { LhViewPart } from "@/src/core";
import { groupToolRuns, pluginCallDispatched, runLiveLabel, runRole, runSummary } from "@/components/tool-run-groups";

/** One collapsed tool-call group: the summary row; open, the rows as they
 *  render on their own. Always starts collapsed (owner, 2026-12-05). */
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
			{open && <div data-testid="tool-run-rows" className="mt-2 border-l border-border pl-3">{children}</div>}
		</div>
	);
}

/** A teacher message's rows with tool runs folded into groups. `rows` is
 *  chat.tsx's own rendering of each part, index-aligned with `parts`. */
export function ToolRunRows({ parts, rows, live, stepCarries }: {
	parts: readonly LhViewPart[];
	rows: readonly ReactNode[];
	/** This message is the turn still streaming. */
	live: boolean;
	stepCarries: (index: number) => boolean;
}) {
	const { snapshot } = usePlugins();
	const jobs = useContext(JobsContext);
	const ctx = {
		reserved: new Set(reservedToolRendererNames()),
		customRenderers: new Set(snapshot.toolRenderers.map((entry) => entry.renderer.toolName)),
		dispatched: (part: LhViewPart) => pluginCallDispatched(part, jobs),
		stepCarries,
	};
	const grouped = groupToolRuns(parts.map((part, index) => runRole(part, index, ctx)));
	return <>{grouped.map((row) => {
		if (row.kind === "part") return rows[row.index];
		const members = row.indices.map((index) => parts[index]!);
		const lastIndex = row.indices[row.indices.length - 1]!;
		const liveLabel = live && lastIndex === parts.length - 1 ? runLiveLabel(parts[lastIndex]) : null;
		return (
			<ToolRunGroup key={`run-${row.indices[0]}`} summary={runSummary(members)} liveLabel={liveLabel}>
				{/* The step hairlines go: rows stack as one list. */}
				{row.indices.filter((index) => parts[index]!.type !== "step-start").map((index) => rows[index])}
			</ToolRunGroup>
		);
	})}</>;
}
