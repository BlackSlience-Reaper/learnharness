"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { MenuShell } from "./menu-shell";
import { useInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { sourceMessageIdOf } from "./render-failure-report";
import { Button } from "./ui/button";

/**
 * Comments on a figure (owner, 2026-12-05). Over a rendered static figure in
 * the session's transcript, or in the open question's attachments beside the
 * dock (they carry the question's message id), the cursor is a crosshair; a click opens a small
 * box at that point. Ask hands the comment to the side chat of the figure's
 * segment; Fix asks for the figure to be changed (a check of its own on the
 * teaching assistant's card, redone at once). The models get no image: the
 * place is said in words (where on the figure, and the labels near it).
 */

/** The fence languages that render a static figure. */
export const FIGURE_COMMENT_LANGUAGES: ReadonlySet<string> = new Set(["tikz", "smiles", "abc", "mermaid"]);

/** A click on a figure, waiting for its comment. */
export interface FigureCommentTarget {
	language: string;
	source: string;
	/** The saved id of the message the figure is in. */
	messageId: string;
	/** Where the learner clicked, in words (figureLocationText). */
	location: string;
	/** A zero-size element at the click point: the box and the side chat open there. */
	marker: HTMLElement;
}

/** Null outside a session's transcript: previews and cards take no comments. */
export const FigureCommentContext = createContext<((target: FigureCommentTarget) => void) | null>(null);

/** A `<text>` element of the figure and where it is on screen. */
export interface PlacedText { text: string; left: number; top: number; right: number; bottom: number }

const MAX_PIECES = 8;
const MAX_LABELS = 3;

/** The figure's labels near a point: the closest text pieces within
 *  `radius`, gathered into lines (TeX writes a label as several pieces,
 *  like `D`, `1`, `/D`, `2`), nearest line first. */
export function labelsNear(texts: readonly PlacedText[], x: number, y: number, radius: number): string[] {
	const distance = (piece: PlacedText) => Math.hypot(Math.max(piece.left - x, 0, x - piece.right), Math.max(piece.top - y, 0, y - piece.bottom));
	const near = texts
		.filter((piece) => piece.text.trim() && distance(piece) <= radius)
		.sort((a, b) => distance(a) - distance(b))
		.slice(0, MAX_PIECES);
	const lines: PlacedText[][] = [];
	for (const piece of near) {
		const middle = (piece.top + piece.bottom) / 2;
		const line = lines.find((pieces) => pieces.some((other) => Math.abs((other.top + other.bottom) / 2 - middle) <= Math.max(other.bottom - other.top, piece.bottom - piece.top) * 0.6
			&& Math.max(other.left, piece.left) - Math.min(other.right, piece.right) <= Math.max(other.bottom - other.top, piece.bottom - piece.top) * 1.5));
		if (line) line.push(piece); else lines.push([piece]);
	}
	return lines
		.map((pieces) => {
			const sorted = [...pieces].sort((a, b) => a.left - b.left);
			const text = sorted.map((piece, index) => {
				const before = sorted[index - 1];
				const gap = before ? piece.left - before.right : 0;
				return `${before && gap > (piece.bottom - piece.top) * 0.3 ? " " : ""}${piece.text.trim()}`;
			}).join("");
			return { text, distance: Math.min(...pieces.map(distance)) };
		})
		.sort((a, b) => a.distance - b.distance)
		.slice(0, MAX_LABELS)
		.map((line) => line.text);
}

/** Where on a figure the learner clicked, in words. `x`, `y`: 0–1 from the top left. */
export function figureLocationText(language: string, x: number, y: number, labels: readonly string[]): string {
	const percent = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 100);
	const near = labels.length > 0 ? `, near the labels: ${labels.map((label) => `"${label}"`).join(", ")}` : "";
	return `The \`${language}\` figure, clicked at about ${percent(x)}% from the left and ${percent(y)}% from the top${near}.`;
}

/** Wraps a rendered figure: the crosshair, and a click opens the comment box. */
export function FigureCommentArea({ language, source, children }: { language: string; source: string; children: ReactNode }) {
	const open = useContext(FigureCommentContext);
	const areaRef = useRef<HTMLDivElement>(null);
	const markerRef = useRef<HTMLSpanElement>(null);
	if (!open || !FIGURE_COMMENT_LANGUAGES.has(language)) return <>{children}</>;
	const onClick = (event: React.MouseEvent<HTMLDivElement>) => {
		const area = areaRef.current, marker = markerRef.current;
		if (!area || !marker || event.button !== 0 || event.defaultPrevented) return;
		if (window.getSelection()?.toString()) return; // a drag that selected text
		if (event.target instanceof Element && event.target.closest("a, button, input, textarea, select, [role='button']")) return;
		const svg = area.querySelector("svg");
		const box = (svg ?? area).getBoundingClientRect();
		const { clientX: x, clientY: y } = event;
		if (box.width <= 0 || box.height <= 0 || x < box.left || x > box.right || y < box.top || y > box.bottom) return;
		const messageId = sourceMessageIdOf(area);
		if (!messageId) return;
		const texts: PlacedText[] = svg ? [...svg.querySelectorAll("text")].map((element) => {
			const rect = element.getBoundingClientRect();
			return { text: element.textContent ?? "", left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
		}) : [];
		const radius = Math.max(40, 0.12 * Math.hypot(box.width, box.height));
		const location = figureLocationText(language, (x - box.left) / box.width, (y - box.top) / box.height, labelsNear(texts, x, y, radius));
		const own = area.getBoundingClientRect();
		marker.style.left = `${x - own.left}px`;
		marker.style.top = `${y - own.top}px`;
		open({ language, source, messageId, location, marker });
	};
	return (
		<div ref={areaRef} data-figure-comment="" className="relative" onClick={onClick}>
			{children}
			<span ref={markerRef} aria-hidden data-figure-comment-marker="" className="pointer-events-none absolute size-0" />
		</div>
	);
}

/**
 * The box at the click: the comment, then Ask (side chat) or Fix (change the
 * figure). Esc, Cancel or a click away closes it and discards what was typed.
 */
export function FigureCommentPopover({ target, askBlocked, onAsk, onFix, onClose }: {
	target: FigureCommentTarget;
	/** Why Ask is off right now (its side chat is mid-answer), or null. */
	askBlocked: string | null;
	/** Each resolves true when it took the comment (the box closes). */
	onAsk: (comment: string, target: FigureCommentTarget) => Promise<boolean> | boolean;
	onFix: (comment: string, target: FigureCommentTarget) => Promise<boolean> | boolean;
	onClose: () => void;
}) {
	const controller = useInteractionLayers();
	const rootRef = useRef<HTMLDivElement>(null);
	const areaRef = useRef<HTMLTextAreaElement>(null);
	const anchorRef = useRef<HTMLElement | null>(target.marker);
	anchorRef.current = target.marker;
	const [draft, setDraft] = useState("");
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	// The dot shows while the box is open.
	useEffect(() => {
		target.marker.dataset.active = "true";
		return () => { delete target.marker.dataset.active; };
	}, [target]);
	useEffect(() => { if (isInteractionScopeEligible(areaRef.current, controller)) areaRef.current?.focus(); }, [controller, target]);
	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
			if (isInteractionScopeEligible(rootRef.current, controller)) onCloseRef.current();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [controller]);

	const run = async (action: typeof onAsk) => {
		if (busy || !draft.trim()) return;
		setBusy(true);
		setFailed(null);
		const ok = await action(draft.trim(), target);
		setBusy(false);
		if (ok) onCloseRef.current();
		else setFailed("Could not send the comment. Try again.");
	};
	const empty = !draft.trim();
	const getAnchorRect = () => target.marker.getBoundingClientRect();
	return (
		<MenuShell testid="figure-comment-popover" anchorRef={anchorRef} getAnchorRect={getAnchorRect} preferredSide="down" align="left"
			menuClass="w-80 rounded-xl border bg-popover p-2 text-sm shadow-xl" onClose={() => { onCloseRef.current(); return "closed"; }}>
			<div ref={rootRef} role="dialog" aria-label="Comment on this figure" className="flex flex-col gap-2">
				<textarea
					ref={areaRef}
					value={draft}
					rows={2}
					aria-label="Comment on this point of the figure"
					placeholder="What about this point? Ask about it, or say what to fix…"
					className="field-sizing-content max-h-40 min-h-16 w-full resize-none rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
					onChange={(event) => setDraft(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== "Escape" || !isInteractionScopeEligible(areaRef.current, controller)) return;
						event.preventDefault();
						event.stopPropagation();
						onCloseRef.current();
					}}
				/>
				{failed ? <p role="status" className="text-xs text-destructive">{failed}</p>
					: askBlocked ? <p role="status" className="text-xs text-muted-foreground">{askBlocked}</p> : null}
				<div className="flex justify-end gap-2">
					<Button type="button" size="xs" variant="outline" onPointerDown={(event) => event.preventDefault()} onClick={() => onCloseRef.current()}>Cancel</Button>
					<Button type="button" size="xs" variant="outline" data-testid="figure-comment-ask" disabled={busy || empty || askBlocked !== null}
						onPointerDown={(event) => event.preventDefault()} onClick={() => { void run(onAsk); }}>Ask</Button>
					<Button type="button" size="xs" data-testid="figure-comment-fix" disabled={busy || empty}
						onPointerDown={(event) => event.preventDefault()} onClick={() => { void run(onFix); }}>Fix</Button>
				</div>
			</div>
		</MenuShell>
	);
}
