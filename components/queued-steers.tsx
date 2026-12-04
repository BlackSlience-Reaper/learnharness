import { CornerDownLeftIcon, PencilIcon } from "lucide-react";

/**
 * THE QUEUED-STEER INDICATOR (owner spec 2026-10-03): steers sent but not
 * yet drained render as quiet one-liners ABOVE the composer shell —
 * right-aligned to where the shell's corner rounding starts, truncated
 * with an ellipsis, no background, no container, roughly half opacity.
 * Visible but very quiet; layout tunable later.
 *
 * A line dies the moment its card lands in the transcript: the drain's
 * verbatim message events upsert the real user card by the client-minted
 * id, and visibleQueuedSteers (session-core, pure) filters the queue
 * against the message ids. A steer parked server-side (stranded behind a
 * question) keeps its line — an honest "waiting for the next run".
 *
 * THE LINE'S TWO ACTIONS (owner spec 2026-12-05): while the plain composer
 * is usable each line carries two always-visible icon buttons in the same
 * quiet tone, brightening on hover — Edit (the message leaves the queue
 * and returns to the composer) and Send now (the ↵ glyph: the running
 * reply is interrupted and this message goes out at once). Without the
 * handlers (a question owns the dock) the line is read-only, as before.
 */
export interface QueuedSteerLine {
	id: string;
	text: string;
}

const ACTION = "flex size-4 shrink-0 cursor-pointer items-center justify-center text-muted-foreground/60 outline-none transition-colors hover:text-foreground focus-visible:text-foreground";

/** The pure body (SSR-pinnable): one right-aligned truncated line per
 *  queued steer, stacked. */
export function QueuedSteersBody({ steers, onEdit, onSendNow }: {
	steers: QueuedSteerLine[];
	/** Take the message back into the composer. */
	onEdit?: (id: string) => void;
	/** Interrupt the running reply and send this message at once. */
	onSendNow?: (id: string) => void;
}) {
	if (steers.length === 0) return null;
	const actions = onEdit !== undefined && onSendNow !== undefined;
	return (
		<div className="flex flex-col items-end gap-0.5 pb-1 pr-4" data-testid="queued-steers">
			{steers.map((s) => {
				const line = (
					<span
						key={s.id}
						title={s.text}
						className="block max-w-[240px] truncate font-ui text-[11px] text-muted-foreground/60"
					>
						{s.text}
					</span>
				);
				if (!actions) return line;
				return (
					<div key={s.id} data-testid="queued-steer" className="flex items-center gap-1.5">
						{line}
						<button type="button" aria-label="Edit" title="Edit" data-testid="queued-steer-edit" className={ACTION} onClick={() => onEdit(s.id)}>
							<PencilIcon className="size-3" />
						</button>
						<button type="button" aria-label="Send now" title="Send now" data-testid="queued-steer-send-now" className={ACTION} onClick={() => onSendNow(s.id)}>
							<CornerDownLeftIcon className="size-3" />
						</button>
					</div>
				);
			})}
		</div>
	);
}
