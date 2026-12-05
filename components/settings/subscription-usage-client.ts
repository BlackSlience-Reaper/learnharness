"use client";

import { useEffect, useState } from "react";
import { useNotifyHub } from "@/components/server-events";
import type { SubscriptionUsageProviderId, SubscriptionUsageReading } from "@/src/core";
import { parseSubscriptionUsage } from "@/src/core/subscription-usage";
import { useNativeSubscriptionBridge } from "./subscription-client";

type Result = { reading: SubscriptionUsageReading | null; loading: boolean };
const LOADING: Result = { reading: null, loading: true };

export function useSubscriptionUsage(providerId: SubscriptionUsageProviderId, check?: number): Result {
	const bridge = useNativeSubscriptionBridge();
	const hub = useNotifyHub();
	const [state, setState] = useState<{ providerId: SubscriptionUsageProviderId; check?: number; result: Result }>();
	useEffect(() => {
		let request: AbortController | undefined;
		const refresh = async () => {
			request?.abort();
			request = new AbortController();
			const { signal } = request;
			// A re-read keeps the meters on screen; only a first read shows loading.
			setState((previous) => previous?.providerId === providerId && previous.result.reading ? { ...previous, check } : { providerId, check, result: LOADING });
			let reading: SubscriptionUsageReading | null = null;
			try {
				if (providerId === "github-copilot") reading = parseSubscriptionUsage(await bridge?.usage?.(providerId));
				else {
					const response = await fetch(`/api/subscriptions/usage?provider=${providerId}`, {
						headers: { "x-learnharness-subscriptions": "1" }, cache: "no-store", signal,
					});
					if (response.ok) reading = parseSubscriptionUsage((await response.json())?.usage);
				}
			} catch { /* unavailable */ }
			if (!signal.aborted) setState({ providerId, check, result: { reading, loading: false } });
		};
		const offChanged = hub?.subscribe("subscriptions-changed", refresh);
		const offUsage = hub?.subscribe("subscription-usage-changed", refresh);
		const offResync = hub?.onResync(refresh);
		const desktop = window.lh?.subscriptionTransport === "web" ? undefined : window.lh;
		const offDesktop = (providerId === "chatgpt" ? desktop?.chatgpt : desktop?.subscriptions)?.onChange(refresh);
		void refresh();
		return () => { request?.abort(); offChanged?.(); offUsage?.(); offResync?.(); offDesktop?.(); };
	}, [providerId, check, bridge, hub]);
	return state && state.providerId === providerId && Object.is(state.check, check) ? state.result : LOADING;
}
