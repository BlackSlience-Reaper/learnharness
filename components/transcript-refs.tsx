"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { ChevronDown, CircleHelp, ImageIcon, Shapes, SlidersHorizontal } from "lucide-react";
import { MessageResponse, streamdownRehypePlugins } from "@/components/ai-elements/message";
import { mdComponents } from "@/components/md-blocks";
import { SubagentSteerCard } from "@/components/artifacts/steer-card";
import { ImageCard } from "@/components/artifacts/image-card";
import { AnsweredCard } from "@/components/answered-card";
import { REF_TAG, rehypeTranscriptRefs } from "@/components/transcript-ref-links";
import { cn } from "@/lib/utils";
import { QUESTION_TOOLS, refLabelsInText, transcriptRefsOf, type ArtifactPartProps, type LhMessage, type LhViewMessage, type LhViewPart, type QuestionAnswerData, type TranscriptRefKind } from "@/src/core";

/**
 * Reference links in the transcript (core/transcript-refs.ts; owner,
 * 2026-12-05): the teacher links an earlier demo, figure, shown image or
 * answered question as `[words](#demo-2)`; the words render as a chip, and
 * the chip opens a copy of the item at the end of that passage — a live,
 * independent demo, the same figure or image card, the read-only answered
 * card — so the learner never scrolls back. Click again to close. What is
 * open is not saved. A label that resolves to nothing shows the words only.
 */

type Resolved =
	| { kind: "demo" | "figure"; message: LhViewMessage }
	| { kind: "image" | "question"; part: LhViewPart };

type Resolver = (label: string) => Resolved | null;

const TranscriptRefsContext = createContext<Resolver | null>(null);

/** The labelled items of the record, resolved against the projected view. */
export function resolveTranscriptRefs(record: readonly LhMessage[], view: readonly LhViewMessage[]): Map<string, Resolved> {
	const messages = new Map(view.map((message) => [message.id, message]));
	const parts = new Map<string, LhViewPart>();
	for (const message of view) for (const part of message.parts) {
		if (typeof part.toolCallId === "string" && part.state === "output-available" && part.type.startsWith("tool-")) parts.set(part.toolCallId, part);
	}
	const out = new Map<string, Resolved>();
	for (const ref of transcriptRefsOf(record)) {
		if (ref.kind === "demo" || ref.kind === "figure") {
			const message = messages.get(ref.key);
			if (message) out.set(ref.label, { kind: ref.kind, message });
			continue;
		}
		const part = parts.get(ref.key);
		if (!part) continue;
		const tool = part.type.slice("tool-".length);
		const fits = ref.kind === "image" ? tool === "show_image" : (QUESTION_TOOLS as readonly string[]).includes(tool);
		if (fits) out.set(ref.label, { kind: ref.kind, part });
	}
	return out;
}

export function TranscriptRefsProvider({ record, view, children }: { record: readonly LhMessage[]; view: readonly LhViewMessage[]; children: ReactNode }) {
	const resolved = useMemo(() => resolveTranscriptRefs(record, view), [record, view]);
	const resolve = useCallback<Resolver>((label) => resolved.get(label) ?? null, [resolved]);
	return <TranscriptRefsContext.Provider value={resolve}>{children}</TranscriptRefsContext.Provider>;
}

interface Passage {
	isOpen: (label: string) => boolean;
	toggle: (label: string) => void;
}
const PassageContext = createContext<Passage | null>(null);

const ICONS: Record<TranscriptRefKind, ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
	demo: SlidersHorizontal,
	figure: Shapes,
	image: ImageIcon,
	question: CircleHelp,
};
const NOUNS: Record<TranscriptRefKind, string> = { demo: "demo", figure: "figure", image: "image", question: "question" };

/** The `lh-ref` element (transcript-ref-links.ts): the teacher's words as a chip. */
export function TranscriptRefChip({ children, ...props }: { children?: ReactNode; "data-lh-ref"?: string }) {
	const resolve = useContext(TranscriptRefsContext);
	const passage = useContext(PassageContext);
	const label = props["data-lh-ref"];
	const target = label && resolve ? resolve(label) : null;
	if (!label || !target || !passage) return <span>{children}</span>;
	const open = passage.isOpen(label);
	const Icon = ICONS[target.kind];
	return (
		<button
			type="button"
			data-testid="transcript-ref-chip"
			data-ref-label={label}
			aria-expanded={open}
			title={open ? `Close the copy of this ${NOUNS[target.kind]}` : `Open this earlier ${NOUNS[target.kind]} here`}
			onClick={() => passage.toggle(label)}
			className={cn(
				"mx-0.5 inline-flex items-center gap-1 rounded border px-1.5 py-px align-baseline font-medium text-primary transition-colors hover:bg-muted",
				open ? "bg-muted" : "bg-muted/50",
			)}
		>
			<Icon aria-hidden className="size-3.5 shrink-0" />
			<span>{children}</span>
			<ChevronDown aria-hidden className={cn("size-3 shrink-0 transition-transform", open && "rotate-180")} />
		</button>
	);
}

/** Built on first render, not at import: md-blocks and message.tsx sit in an
 *  import cycle with the transcript, so their exports may not exist yet. */
let refMarkdown: { components: typeof mdComponents; rehypePlugins: typeof streamdownRehypePlugins } | null = null;
function refMarkdownProps() {
	refMarkdown ??= {
		components: { ...mdComponents, [REF_TAG]: TranscriptRefChip } as typeof mdComponents,
		rehypePlugins: [...streamdownRehypePlugins, rehypeTranscriptRefs] as typeof streamdownRehypePlugins,
	};
	return refMarkdown;
}

function RefCopy({ target }: { target: Resolved }) {
	switch (target.kind) {
		case "demo":
		case "figure":
			return <SubagentSteerCard message={target.message} />;
		case "image":
			return <ImageCard part={target.part as unknown as ArtifactPartProps["part"]} />;
		case "question":
			// No source mark: the original card is the quotable one.
			return <AnsweredCard answer={target.part.output as QuestionAnswerData} input={target.part.input} toolCallId={target.part.toolCallId as string} />;
	}
}

/** A teacher text passage in the transcript: its markdown with reference
 *  chips, then the copies the learner opened, in the order they are linked. */
export function TranscriptText({ children, isAnimating }: { children?: string; isAnimating?: boolean }) {
	const resolve = useContext(TranscriptRefsContext);
	const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
	const passage = useMemo<Passage>(() => ({
		isOpen: (label) => open.has(label),
		toggle: (label) => setOpen((prev) => {
			const next = new Set(prev);
			if (!next.delete(label)) next.add(label);
			return next;
		}),
	}), [open]);
	const copies = open.size > 0 && resolve
		? refLabelsInText(children ?? "").filter((label) => open.has(label)).flatMap((label) => {
			const target = resolve(label);
			return target ? [{ label, target }] : [];
		})
		: [];
	return (
		<PassageContext.Provider value={passage}>
			<MessageResponse isAnimating={isAnimating} {...refMarkdownProps()}>{children}</MessageResponse>
			{copies.map(({ label, target }) => (
				<div key={label} data-testid="transcript-ref-copy" data-ref-label={label} className="mt-3">
					<RefCopy target={target} />
				</div>
			))}
		</PassageContext.Provider>
	);
}
