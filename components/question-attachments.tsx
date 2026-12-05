"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type RefObject } from "react";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { JobsContext } from "@/components/jobs-context";
import { useSessionMermaid } from "@/components/session-overlay";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { SvgImage } from "@/components/artifacts/svg-image";
import { imageSvgDocument } from "@/components/artifacts/image-card";
import { useImageSnapshot } from "@/components/artifacts/use-image-snapshot";
import {
	embedLearnerImage,
	readQuestionAttachments,
	type QuestionAttachment,
	type QuestionAttachmentRecords,
	type ResolvedQuestionAttachment,
	type VisualResult,
} from "@/src/core";

/**
 * Question attachments on the client (owner design 2026-12-02): the items
 * a question carries beside it — in the dock band's flank while it is asked
 * (or above the card when the flank is too narrow), and above the question
 * text in its answered card. Text renders from the call args; image/pdf from
 * the session's resolved snapshots; visual from the jobs feed.
 */

export const QuestionAttachmentRecordsContext = createContext<QuestionAttachmentRecords>({});

/** The session's resolved attachments: fetched on mount, on
 *  question-attachments-changed, and on channel resync. */
export function useQuestionAttachmentRecords(chatId: string): QuestionAttachmentRecords {
	const [records, setRecords] = useState<QuestionAttachmentRecords>({});
	const serial = useRef(0);
	const refresh = useCallback(async () => {
		const request = ++serial.current;
		try {
			const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/question-attachments`, { cache: "no-store" });
			if (!response.ok) return;
			const payload = await response.json() as { records?: QuestionAttachmentRecords };
			if (request === serial.current) setRecords(payload.records ?? {});
		} catch { /* the next change or resync retries */ }
	}, [chatId]);
	useEffect(() => { void refresh(); }, [refresh]);
	useServerEvent("question-attachments-changed", (event) => { if (event.chatId === chatId) void refresh(); });
	useServerResync(() => { void refresh(); });
	return records;
}

/** Whether a question call carries attachments worth a layout slot. */
export function hasQuestionAttachments(input: unknown): boolean {
	return readQuestionAttachments(input).attachments.length > 0;
}

/** The message an open question's attachments belong to (owner, 2026-12-05):
 *  their figures take comments and their text is citable, as in the
 *  transcript. A live c_ message has no saved id to point at yet. */
export function questionAttachmentsSourceId(pending: { messageId: string } | null | undefined): string | undefined {
	return pending && pending.messageId && !pending.messageId.startsWith("c_") ? pending.messageId : undefined;
}

/** A figure the flank may scale: an image or a diagram's root svg, not an
 *  icon-sized one and not a piece of a typeset formula. */
const FLANK_FIGURE_MIN_PX = 40;
const FLANK_FIT_MARK = "data-flank-fit";

function flankFigures(list: HTMLElement): HTMLElement[] {
	return [...list.querySelectorAll<HTMLElement>("img, svg")].filter((el) => !el.parentElement?.closest("svg") && !el.closest(".katex"));
}

/** Fit the flank list into its box without scrolling (owner, 2026-12-05: a
 *  figure is shown whole). Returns the list's natural height: what it needs
 *  at this width with every figure at the size its width allows. The band
 *  beside the question grows to that (DockOverlay); only when the band has
 *  reached its cap is the list still taller than its box, and then the
 *  figures are scaled down together by what is missing. Text keeps its
 *  size, so text that does not fit on its own still scrolls. */
export function fitFlankFigures(list: HTMLElement): number {
	const figures = flankFigures(list);
	for (const figure of figures) {
		if (!figure.hasAttribute(FLANK_FIT_MARK)) continue;
		figure.style.removeProperty("width");
		figure.removeAttribute(FLANK_FIT_MARK);
	}
	const natural = list.scrollHeight;
	const missing = natural - list.clientHeight;
	if (missing <= 1) return natural;
	const sized = figures.map((figure) => ({ figure, rect: figure.getBoundingClientRect() })).filter(({ rect }) => rect.height >= FLANK_FIGURE_MIN_PX);
	const total = sized.reduce((sum, { rect }) => sum + rect.height, 0);
	// One pixel spare: sub-pixel heights must not leave a scrollbar behind.
	const target = total - missing - 1;
	if (target <= 0) return natural;
	for (const { figure, rect } of sized) {
		// Width drives both kinds: their height follows it (h-auto / viewBox).
		figure.style.width = `${rect.width * target / total}px`;
		figure.setAttribute(FLANK_FIT_MARK, "");
	}
	return natural;
}

/** Keep the flank list fitted while its box or its content changes (the
 *  band resizing, images loading, a diagram finishing its render). */
function useFlankFit(listRef: RefObject<HTMLDivElement | null>, enabled: boolean, onNaturalHeight: ((height: number) => void) | undefined) {
	const report = useRef(onNaturalHeight);
	report.current = onNaturalHeight;
	useEffect(() => {
		const list = listRef.current;
		if (!enabled || !list) return;
		const fit = () => report.current?.(fitFlankFigures(list));
		fit();
		// Re-fitting ends where it started (same natural sizes, same widths),
		// so the observer settles after one extra pass.
		const observer = new ResizeObserver(fit);
		// The flank too: a list holding scaled-down figures keeps its size when
		// the flank gets room again (the question unfolding, the window growing).
		if (list.parentElement) observer.observe(list.parentElement);
		observer.observe(list);
		for (const child of list.children) observer.observe(child);
		return () => observer.disconnect();
	}, [listRef, enabled]);
}

export function QuestionAttachmentList({
	toolCallId,
	input,
	variant,
	sourceMessageId,
	onNaturalHeight,
}: {
	toolCallId: string;
	input: unknown;
	/** flank: beside the dock (fills the flank's height); inline: above the
	 *  card in the dock (height-capped); answered: inside the answered card. */
	variant: "flank" | "inline" | "answered";
	/** The question's saved message: the material becomes citable text of it,
	 *  and its figures take comments (crosshair, Ask/Fix). */
	sourceMessageId?: string;
	/** The flank only: the height the list needs to show everything unscaled. */
	onNaturalHeight?: (height: number) => void;
}) {
	const { attachments } = readQuestionAttachments(input);
	const records = useContext(QuestionAttachmentRecordsContext);
	const listRef = useRef<HTMLDivElement>(null);
	useFlankFit(listRef, variant === "flank" && attachments.length > 0, onNaturalHeight);
	if (attachments.length === 0) return null;
	const resolved = records[toolCallId] ?? [];
	const figureClass =
		variant === "flank" ? "max-h-[60vh]" : variant === "inline" ? "max-h-[33vh]" : "max-h-[50vh]";
	return (
		<div
			ref={listRef}
			data-testid={`question-attachments-${variant}`}
			data-source-message-id={sourceMessageId}
			className={
				variant === "flank"
					// max-w-full: the flank aligns items to one edge, so without a
					// cap the list takes the figure's natural width and spills past
					// the flank (under the sidebar); capped, the figure scales down.
					// overflow-y-auto: only for text too long to fit (fitFlankFigures).
					? "flex max-h-full min-w-0 max-w-full flex-col gap-3 overflow-y-auto"
					: variant === "inline"
						? "mb-2 flex max-h-[33vh] flex-col gap-3 overflow-y-auto rounded-2xl border bg-card/60 p-3"
						: "mb-3 flex flex-col gap-3"
			}
		>
			{attachments.map((item, index) => (
				<AttachmentItem key={index} item={item} resolved={resolved.find((r) => r.index === index)} figureClass={figureClass} />
			))}
		</div>
	);
}

function AttachmentItem({ item, resolved, figureClass }: { item: QuestionAttachment; resolved?: ResolvedQuestionAttachment; figureClass: string }) {
	if ("text" in item) {
		return (
			<div className="text-sm" data-testid="question-attachment-text">
				<ToolContentResponse>{item.text}</ToolContentResponse>
			</div>
		);
	}
	if ("visual" in item) return <VisualAttachment jobId={item.visual} caption={item.caption} figureClass={figureClass} />;
	const note = "pdf" in item && resolved?.crop === "running"
		? "Cropping the figure…"
		: "pdf" in item && resolved?.crop === "failed"
			? "Couldn't crop the figure — showing the whole page."
			: undefined;
	return <SnapshotAttachment resolved={resolved} caption={item.caption} note={note} figureClass={figureClass} />;
}

function Caption({ caption, note }: { caption?: string; note?: string }) {
	if (!caption && !note) return null;
	return (
		<div className="mt-1 text-xs text-muted-foreground">
			{caption}
			{caption && note ? " · " : ""}
			{note && <span className="italic">{note}</span>}
		</div>
	);
}

function Placeholder({ text }: { text: string }) {
	return <div className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground" role="status">{text}</div>;
}

function SnapshotAttachment({ resolved, caption, note, figureClass }: { resolved?: ResolvedQuestionAttachment; caption?: string; note?: string; figureClass: string }) {
	const snapshot = useImageSnapshot(resolved?.snapshotId);
	const overlay = useSessionMermaid();
	if (!resolved || !snapshot.image) {
		return (
			<figure data-testid="question-attachment-image">
				<Placeholder text={snapshot.failed ? "The image could not be loaded." : "Loading image…"} />
				<Caption caption={caption} note={note} />
			</figure>
		);
	}
	const image = snapshot.image;
	return (
		<figure data-testid="question-attachment-image">
			<button
				type="button"
				className="block w-fit max-w-full cursor-zoom-in overflow-hidden rounded-lg bg-white"
				onClick={() => overlay?.openFigure(imageSvgDocument(image), false)}
				aria-label="Open the figure large"
			>
				{/* eslint-disable-next-line @next/next/no-img-element */}
				<img
					src={`data:${image.mimeType};base64,${image.data}`}
					alt={caption ?? "Figure"}
					width={image.width}
					height={image.height}
					draggable={false}
					className={`block h-auto w-auto max-w-full ${figureClass}`}
				/>
			</button>
			<Caption caption={caption} note={note} />
		</figure>
	);
}

function VisualAttachment({ jobId, caption, figureClass }: { jobId: string; caption?: string; figureClass: string }) {
	const job = useContext(JobsContext).find((j) => j.id === jobId);
	const result = job?.status === "done" ? (job.result as VisualResult | undefined) : undefined;
	const snapshot = useImageSnapshot(result?.image?.snapshotId);
	const overlay = useSessionMermaid();
	if (!job || job.status === "running") return <figure data-testid="question-attachment-visual"><Placeholder text="Drawing the figure…" /><Caption caption={caption} /></figure>;
	if (!result || typeof result.svg !== "string" || result.svg.length === 0) {
		return <figure data-testid="question-attachment-visual"><Placeholder text="The figure could not be drawn." /><Caption caption={caption} /></figure>;
	}
	if (result.image && !snapshot.image) {
		return <figure data-testid="question-attachment-visual"><Placeholder text={snapshot.failed ? "The image could not be loaded." : "Loading image…"} /><Caption caption={caption} /></figure>;
	}
	const svg = result.image && snapshot.image ? embedLearnerImage(result.svg, snapshot.image) : result.svg;
	return (
		<figure data-testid="question-attachment-visual">
			<button
				type="button"
				className="block w-fit max-w-full cursor-zoom-in overflow-hidden rounded-lg bg-white"
				onClick={() => overlay?.openFigure(svg, false)}
				aria-label="Open the figure large"
			>
				<SvgImage svg={svg} className={`block h-auto w-auto max-w-full ${figureClass}`} />
			</button>
			<Caption caption={caption} />
		</figure>
	);
}
