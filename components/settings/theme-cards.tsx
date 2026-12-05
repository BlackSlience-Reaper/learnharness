"use client";
/**
 * THE THEME PICKER: two cards, Claude Dark and Claude Light (Claude UI
 * wave, 2026-12-05).
 *
 * Each card previews its theme with literal colors (never the page's live
 * tokens): a miniature of the app (a sidebar strip, a title, two lines of
 * text and the accent send button) on the theme background. Picking a card
 * only changes `appearance.theme`; overrides ride along untouched.
 */

import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Theme } from "@/src/core";

/** The literal-color miniature: never reads the page tokens. */
function Preview({ theme }: { theme: Theme }) {
	const c = theme.colors;
	return (
		<span
			aria-hidden
			className="flex h-24 overflow-hidden rounded-lg"
			style={{ background: c.background, boxShadow: `inset 0 0 0 1px ${c.border}` }}
		>
			<span className="flex w-1/4 flex-col gap-1.5 p-2.5" style={{ background: c.surface }}>
				<span className="h-1.5 w-3/4 rounded-full" style={{ background: c.textMuted, opacity: 0.6 }} />
				<span className="h-1.5 w-1/2 rounded-full" style={{ background: c.textMuted, opacity: 0.4 }} />
				<span className="h-1.5 w-2/3 rounded-full" style={{ background: c.textMuted, opacity: 0.4 }} />
			</span>
			<span className="flex flex-1 flex-col justify-between p-3">
				<span className="flex flex-col gap-1.5">
					<span className="font-title text-base leading-none" style={{ color: c.bold }}>Aa</span>
					<span className="h-1.5 w-5/6 rounded-full" style={{ background: c.text, opacity: 0.55 }} />
					<span className="h-1.5 w-2/3 rounded-full" style={{ background: c.text, opacity: 0.55 }} />
				</span>
				<span
					className="flex h-5 items-center justify-end rounded-md pr-0.5"
					style={{ background: theme.mode === "light" ? "#ffffff" : c.surface, boxShadow: `inset 0 0 0 1px ${c.border}` }}
				>
					<span className="size-4 rounded" style={{ background: c.accent }} />
				</span>
			</span>
		</span>
	);
}

/** The Theme row of Settings → Appearance (see the file header). */
export function ThemeCards({
	themes,
	active,
	onSelect,
}: {
	/** The built-in themes, in card order. */
	themes: readonly Theme[];
	/** The active theme — its card is pressed. */
	active: Theme;
	onSelect: (id: string) => void;
}) {
	return (
		<div data-testid="row-theme" className="flex flex-col gap-3 py-1">
			<span className="min-w-0">
				<span className="block font-prose text-(length:--lh-prose-size)">Theme</span>
				<span data-testid="theme-hint" className="block text-xs text-muted-foreground">
					{active.name} sets every color below
				</span>
			</span>
			<div className="grid grid-cols-2 gap-3">
				{themes.map((theme) => {
					const selected = theme.id === active.id;
					return (
						<button
							key={theme.id}
							type="button"
							data-testid={`theme-card-${theme.id}`}
							aria-pressed={selected}
							onClick={() => onSelect(theme.id)}
							className={cn(
								"flex w-full flex-col gap-2.5 rounded-xl p-2 text-left transition-colors",
								selected ? "bg-accent" : "hover:bg-accent/60",
							)}
						>
							<Preview theme={theme} />
							<span className="flex items-center gap-1.5 px-1 pb-0.5 text-sm font-medium">
								{selected && <CheckIcon className="size-3.5 shrink-0 text-(--lh-accent)" strokeWidth={2.5} />}
								<span className="truncate">{theme.name}</span>
							</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}
