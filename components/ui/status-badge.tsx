import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** Plain-text, noninteractive badge; callers supply any meaning and color. */
export function StatusBadge({ text, color, className, style }: { text: string; color?: string; className?: string; style?: CSSProperties }) {
	return (
		<span
			data-slot="status-badge"
			className={cn(
				"rounded px-1.5 py-0.5 font-ui text-xs font-medium uppercase tracking-wide",
				color === undefined && "bg-muted text-muted-foreground",
				className,
			)}
			style={{
				...(color === undefined ? {} : { color, backgroundColor: `color-mix(in oklab, ${color} 15%, transparent)` }),
				...style,
			}}
		>
			{text}
		</span>
	);
}
