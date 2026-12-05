"use client";
/**
 * Plan-usage meters shared by every subscription row (2026-12-05): the
 * format Claude's own settings use — label with its reset time on the
 * left, a thin bar, "N% used" on the right.
 */
import type { SubscriptionUsageWindow } from "@/src/core";

function clock(at: Date): string {
	return at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** "Resets at 2:40 AM" today, "Resets Wednesday 1:00 PM" within the week, else the date. */
export function usageResetLabel(iso: string | null, now = new Date()): string | null {
	if (!iso) return null;
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return null;
	if (at.toDateString() === now.toDateString()) return `Resets at ${clock(at)}`;
	if (at.getTime() - now.getTime() < 6 * 24 * 3600_000) return `Resets ${at.toLocaleDateString("en-US", { weekday: "long" })} ${clock(at)}`;
	return `Resets ${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${clock(at)}`;
}

/** A reading is from the last request: once its window has reset, it is 0% used. */
export function windowHasReset(window: Pick<SubscriptionUsageWindow, "resetsAt">, now: number): boolean {
	return window.resetsAt !== null && Date.parse(window.resetsAt) <= now;
}

function UsageMeter({ window, now }: { window: SubscriptionUsageWindow; now: number }) {
	const reset = windowHasReset(window, now);
	const used = reset ? 0 : window.utilization === null ? null : Math.round(Math.min(100, Math.max(0, window.utilization)));
	const full = used !== null && used >= 100;
	const resetLabel = reset ? null : usageResetLabel(window.resetsAt, new Date(now));
	const sub = [resetLabel, reset ? null : window.detail].filter(Boolean).join(" · ");
	return <div className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)_5.5rem] items-center gap-4" data-testid="usage-meter">
		<div className="min-w-0">
			<div className="truncate text-sm text-foreground">{window.label}</div>
			{sub && <div className="truncate text-xs text-muted-foreground">{sub}</div>}
		</div>
		<div className="h-1.5 overflow-hidden rounded-full bg-foreground/10" role="progressbar" aria-label={window.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={used ?? undefined}>
			<div className={`h-full rounded-full ${full ? "bg-error" : "bg-usage"}`} style={{ width: `${used ?? 0}%` }} />
		</div>
		<span className={`text-right text-xs tabular-nums ${full ? "text-error" : "text-muted-foreground"}`}>{used === null ? "—" : `${used}% used`}</span>
	</div>;
}

export function UsageMeters({ windows, testid }: { windows: readonly SubscriptionUsageWindow[]; testid?: string }) {
	const now = Date.now();
	return <div className="space-y-3.5" data-testid={testid}>
		{windows.map((window) => <UsageMeter key={window.label} window={window} now={now} />)}
	</div>;
}

/** No reading available: say so plainly and point at the provider's own page. */
export function UsageUnavailable({ href, note = "Usage not available yet" }: { href: string; note?: string }) {
	return <p className="text-xs text-muted-foreground" data-testid="usage-unavailable">
		{note} · <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">View usage ↗</a>
	</p>;
}
