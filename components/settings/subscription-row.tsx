"use client";
/**
 * One subscription in Settings › Providers (2026-12-05, Claude-style list):
 * the provider's mark, its name with a one-line status under it, the
 * row's control on the right, and its usage meters beneath.
 */
import type { ReactNode } from "react";
import { ProviderIcon, type SubscriptionIconId } from "./provider-icons";

export function SubscriptionRow({ icon, name, status, control, children, testid }: {
	icon: SubscriptionIconId;
	name: string;
	status?: ReactNode;
	control?: ReactNode;
	children?: ReactNode;
	testid?: string;
}) {
	return <div data-setting-row="" data-testid={testid} className="flex gap-3.5 border-b border-border/60 py-4 font-prose first:pt-1 last:border-b-0">
		<span className="flex h-5 items-center pt-0.5 text-foreground"><ProviderIcon id={icon} className="size-[18px]" /></span>
		<div className="min-w-0 flex-1">
			<div className="flex min-h-5 flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<div className="min-w-0">
					<div className="text-sm font-medium text-foreground">{name}</div>
					{status && <div className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{status}</div>}
				</div>
				{control && <div className="flex shrink-0 items-center gap-2">{control}</div>}
			</div>
			{children && <div className="mt-3 space-y-3">{children}</div>}
		</div>
	</div>;
}
