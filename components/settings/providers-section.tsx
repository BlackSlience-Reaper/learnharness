"use client";
/**
 * Settings › Providers (2026-12-05 redesign). Two kinds of connection:
 *  - API keys: one row that opens its own sub-page (KeysSection: Models,
 *    Dictation, Search);
 *  - Subscriptions: listed right here, each with its plan usage.
 */
import { useEffect, useState } from "react";
import type { AuthKeyStatus } from "@/src/core";
import { useSettingsSaved } from "@/components/settings-signal";
import { SettingsGroup } from "./controls.tsx";
import { SubscriptionList } from "./subscription-list.tsx";

function useKeyCount(): number | null {
	const [count, setCount] = useState<number | null>(null);
	const [version, setVersion] = useState(0);
	useSettingsSaved((section) => { if (section === "keys") setVersion((v) => v + 1); });
	useEffect(() => {
		const controller = new AbortController();
		fetch("/api/keys", { cache: "no-store", signal: controller.signal })
			.then((r) => r.ok ? r.json() as Promise<{ keys?: AuthKeyStatus[] }> : Promise.reject(new Error(String(r.status))))
			.then((body) => setCount((body.keys ?? []).filter((k) => k.present).length))
			.catch(() => { if (!controller.signal.aborted) setCount(null); });
		return () => controller.abort();
	}, [version]);
	return count;
}

export function ProvidersSection({ onOpenKeys }: { onOpenKeys: () => void }) {
	const count = useKeyCount();
	return <>
		<div data-testid="group-api-keys" className="font-prose">
			<button type="button" onClick={onOpenKeys} data-testid="open-api-keys" data-setting-row=""
				className="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-accent/60">
				<span className="min-w-0">
					<span className="block text-sm text-foreground">API keys</span>
					<span className="mt-0.5 block text-[13px] text-muted-foreground">
						{count === null ? "Models, dictation and search" : count === 0 ? "No keys set" : `${count} ${count === 1 ? "key" : "keys"} set`}
					</span>
				</span>
				<svg viewBox="0 0 16 16" className="size-4 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
			</button>
		</div>
		<SettingsGroup label="Subscriptions" testid="group-subscriptions">
			<SubscriptionList />
		</SettingsGroup>
	</>;
}
