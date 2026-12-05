"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SetMemberState } from "@/components/question-set";

const DOT_LABEL: Record<SetMemberState, string> = {
	empty: "not answered yet",
	answered: "answered",
	skipped: "skipped",
	locked: "checked",
};

/** The set's header: "‹ 2 / 4 ›" and one dot per question (bright once it
 *  has an answer, faint when skipped). */
export function QuestionSetNav({ index, states, onGo, disabled = false }: {
	/** The shown question, 0-based. */
	index: number;
	states: readonly SetMemberState[];
	onGo: (index: number) => void;
	disabled?: boolean;
}) {
	const total = states.length;
	return (
		<div data-testid="question-set-nav" className="flex items-center gap-2 px-4 pt-2 font-ui text-xs text-muted-foreground">
			<button
				type="button"
				aria-label="Previous question"
				data-testid="question-set-prev"
				disabled={disabled || index === 0}
				onClick={() => onGo(index - 1)}
				className="rounded p-0.5 hover:bg-accent disabled:opacity-40"
			>
				<ChevronLeftIcon className="size-3.5" />
			</button>
			<span data-testid="question-set-position" className="tabular-nums">{index + 1} / {total}</span>
			<button
				type="button"
				aria-label="Next question"
				data-testid="question-set-next"
				disabled={disabled || index === total - 1}
				onClick={() => onGo(index + 1)}
				className="rounded p-0.5 hover:bg-accent disabled:opacity-40"
			>
				<ChevronRightIcon className="size-3.5" />
			</button>
			<span className="ml-1 flex items-center gap-1.5">
				{states.map((state, i) => (
					<button
						key={i}
						type="button"
						aria-label={`Question ${i + 1}: ${DOT_LABEL[state]}`}
						aria-current={i === index ? "step" : undefined}
						data-testid="question-set-dot"
						data-state={state}
						disabled={disabled || i === index}
						onClick={() => onGo(i)}
						className={cn(
							"size-2 rounded-full transition-colors",
							state === "answered" || state === "locked" ? "bg-primary" : state === "skipped" ? "bg-muted-foreground/15" : "bg-muted-foreground/40",
							i === index && "ring-2 ring-primary/30 ring-offset-1 ring-offset-background",
						)}
					/>
				))}
			</span>
		</div>
	);
}

/** A question the dock cannot reopen as a form: a checked numeric answer
 *  or challenge (locked, its result shows) or a skipped one. */
export function QuestionSetHeldView({ state, card, last, othersReady, busy, onPrimary, onUnskip }: {
	state: "locked" | "skipped";
	/** The checked answer's card (locked). */
	card?: ReactNode;
	last: boolean;
	othersReady: boolean;
	busy: boolean;
	onPrimary: () => void;
	onUnskip: () => void;
}) {
	return (
		<div data-testid="question-set-held" data-state={state} className="px-4 pb-3 pt-2">
			{state === "locked" ? card : (
				<p className="py-2 text-sm text-muted-foreground">You skipped this question.</p>
			)}
			<div className="mt-2 flex items-center justify-end gap-2">
				{state === "skipped" && (
					<Button type="button" variant="ghost" data-testid="question-set-unskip" onClick={onUnskip} className="h-9 rounded-[6px] px-3 text-sm">
						Answer it
					</Button>
				)}
				<Button
					type="button"
					data-testid="question-set-primary"
					disabled={busy || (last && !othersReady)}
					onClick={onPrimary}
					className="h-9 rounded-[6px] px-3.5 text-sm font-medium"
				>
					{last ? "Submit all" : "Next"}
				</Button>
			</div>
		</div>
	);
}
