"use client";

import katex from "katex";
import { forwardRef, Fragment, useImperativeHandle, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { mathPlainText, readTemplateValues, templatePieces, type TemplatePiece } from "@/src/core";
import { cn } from "@/lib/utils";

/**
 * THE FILL-IN FORM (owner, 2026-12-05): a question's thinking template is
 * read-only formatted text — math rendered like the question's — and each
 * ___ is a small box to type in. Only the boxes take input; the dock turns
 * the values back into the template's text (core fillTemplate).
 */

/** What the dock asks of the form: focus, and dictation into a box. */
export interface TemplateFillHandle {
	/** Focus the first empty box (else the first). False: no box. */
	focus: () => boolean;
	/** Which box dictation fills: the focused one, else the first empty one, else the last. */
	targetIndex: () => number;
}

/** A formula piece: KaTeX when it parses alone (a split formula's pieces
 *  may not), else its plain text. */
function MathPiece({ tex, display }: { tex: string; display: boolean }) {
	const html = useMemo(() => {
		try {
			return katex.renderToString(tex, { throwOnError: true, displayMode: false, output: "html", strict: false, trust: false });
		} catch {
			return null;
		}
	}, [tex]);
	if (html === null) return <span data-template-math-fallback="">{mathPlainText(tex)}</span>;
	// eslint-disable-next-line react/no-danger -- KaTeX output of the teacher's own formula, trust off
	return <span className={display ? "mx-1" : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Prose: **bold** kept, line breaks kept. */
function TextPiece({ text }: { text: string }) {
	const parts = text.split(/(\*\*[^*]+\*\*)/g);
	return <>{parts.map((part, i) => /^\*\*[^*]+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>)}</>;
}

export const TemplateFill = forwardRef<TemplateFillHandle, {
	template: string;
	values: readonly string[];
	onChange: (index: number, value: string) => void;
	/** Enter in a box. */
	onSubmit: () => void;
	/** Keys the dock handles first (Esc ending dictation); true when handled. */
	onKeyDown?: (event: ReactKeyboardEvent<HTMLInputElement>) => boolean;
	readOnly?: boolean;
	className?: string;
}>(function TemplateFill({ template, values, onChange, onSubmit, onKeyDown, readOnly, className }, ref) {
	const pieces = useMemo<TemplatePiece[]>(() => templatePieces(template), [template]);
	const boxes = useRef<(HTMLInputElement | null)[]>([]);
	const focused = useRef<number | null>(null);
	useImperativeHandle(ref, () => ({
		focus: () => {
			const list = boxes.current.filter(Boolean) as HTMLInputElement[];
			const box = list.find((input) => !input.value.trim()) ?? list[0];
			if (!box) return false;
			box.focus({ preventScroll: true });
			return true;
		},
		targetIndex: () => {
			if (focused.current !== null) return focused.current;
			const empty = values.findIndex((value) => !value.trim());
			return empty >= 0 ? empty : Math.max(0, values.length - 1);
		},
	}), [values]);

	const move = (from: number, step: number) => {
		const box = boxes.current[from + step];
		if (!box) return false;
		box.focus();
		box.select();
		return true;
	};

	return (
		<div data-testid="template-fill" className={cn("whitespace-pre-wrap leading-8", className)}>
			{pieces.map((piece, i) => {
				if (piece.kind === "text") return <TextPiece key={i} text={piece.text} />;
				if (piece.kind === "code") return <code key={i} className="rounded bg-muted px-1 font-mono text-[0.9em]">{piece.text}</code>;
				if (piece.kind === "math") return <MathPiece key={i} tex={piece.tex} display={piece.display} />;
				const index = piece.index;
				const value = values[index] ?? "";
				return (
					<input
						key={i}
						ref={(element) => { boxes.current[index] = element; }}
						type="text"
						data-template-blank={index}
						aria-label={`Blank ${index + 1}`}
						value={value}
						readOnly={readOnly}
						tabIndex={readOnly ? -1 : undefined}
						autoComplete="off"
						spellCheck={false}
						onChange={(event) => onChange(index, event.target.value)}
						onFocus={() => { focused.current = index; }}
						onBlur={() => { if (focused.current === index) focused.current = null; }}
						onKeyDown={(event) => {
							if (onKeyDown?.(event)) return;
							if (event.nativeEvent.isComposing) return;
							// Tab / Shift+Tab: the next / previous box. Tab past the last
							// box moves on as usual; Shift+Tab in the first stays (the
							// app's global Shift+Tab must not fire from a box).
							if (event.key === "Tab" && !event.altKey && !event.metaKey && !event.ctrlKey) {
								if (move(index, event.shiftKey ? -1 : 1) || event.shiftKey) {
									event.preventDefault();
									event.stopPropagation();
								}
								return;
							}
							if (event.key === "Enter" && !event.shiftKey) {
								event.preventDefault();
								onSubmit();
							}
						}}
						// Grows with what is typed; three characters when empty.
						style={{ width: `calc(${Math.max(3, [...value].length) + 1}ch + 0.5rem)` }}
						className="lh-input mx-0.5 inline-block h-7 max-w-full rounded-md border border-border bg-background px-1.5 text-center align-baseline text-sm text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
					/>
				);
			})}
		</div>
	);
});

/** A submitted templated answer or thinking, shown as the form it was
 *  filled in (math rendered, the values in their boxes, read-only).
 *  Text that is not this template filled in shows as `fallback`. */
export function FilledTemplate({ template, text, fallback, className }: { template: string; text: string; fallback: ReactNode; className?: string }) {
	const values = useMemo(() => readTemplateValues(template, text), [template, text]);
	if (!values) return <>{fallback}</>;
	return <TemplateFill template={template} values={values} onChange={() => {}} onSubmit={() => {}} readOnly className={className} />;
}
