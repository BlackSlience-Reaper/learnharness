"use client";
/**
 * Settings › Providers › Subscriptions (2026-12-05): every account-based
 * connection in one list — ChatGPT, Claude (the Claude Code CLI, folded in
 * from the old "External CLI" group), GitHub Copilot and Grok — each with
 * its mark, status, control and plan usage. The connect/manage dialogs are
 * the existing ones, opened through their root providers.
 */
import { NATIVE_SUBSCRIPTIONS, type NativeSubscriptionProviderId, type SubscriptionUsageProviderId } from "@/src/core";
import { Button } from "@/components/ui/button";
import { useChatGPTUI } from "./chatgpt-connection";
import { emptySubscriptionStatus, useNativeSubscriptionUI } from "./subscription-connections";
import { ClaudeCodeInstallationStatus } from "./claude-code-status";
import { SubscriptionRow } from "./subscription-row";
import { UsageMeters, UsageUnavailable } from "./usage-meters";
import { useSubscriptionUsage } from "./subscription-usage-client";

const USAGE_PAGE: Record<SubscriptionUsageProviderId, string> = {
	chatgpt: "https://chatgpt.com/settings/usage",
	"github-copilot": "https://github.com/settings/copilot/features",
	xai: "https://grok.com/",
};

function Usage({ providerId }: { providerId: SubscriptionUsageProviderId }) {
	const { reading, loading } = useSubscriptionUsage(providerId);
	if (reading && reading.windows.length > 0) return <UsageMeters windows={reading.windows} testid={`${providerId}-usage`} />;
	if (loading) return <p className="text-xs text-muted-foreground">Reading usage…</p>;
	// ChatGPT's sign-in responses carry no rate-limit headers (checked 2026-12-05),
	// so only Grok can still produce a reading from a request.
	const note = providerId === "xai" ? "No usage reading yet" : "Usage not available";
	return <UsageUnavailable href={USAGE_PAGE[providerId]} note={note} />;
}

function ActionButton({ connected, disabled, onClick, testid }: { connected: boolean; disabled: boolean; onClick: () => void; testid?: string }) {
	return <Button type="button" size="xs" variant={connected ? "ghost" : "outline"} data-testid={testid}
		className={`cursor-pointer disabled:cursor-not-allowed ${connected ? "text-muted-foreground hover:text-foreground" : ""}`}
		disabled={disabled} onClick={onClick}>{connected ? "Manage…" : "Connect"}</Button>;
}

function ChatGPTRow() {
	const ui = useChatGPTUI();
	const active = ui.status.accounts.find((a) => a.id === ui.status.activeId && a.connected);
	const accounts = ui.status.accounts.filter((a) => a.connected);
	const status = active
		? accounts.length > 1
			? <select aria-label="ChatGPT account" value={active.id} disabled={ui.busy || ui.status.pending} onChange={(event) => ui.select(event.target.value)}
				className="-ml-0.5 max-w-full rounded-sm border border-border bg-background px-1.5 py-0.5 text-[13px] text-foreground">
				{accounts.map((a) => <option key={a.id} value={a.id}>{a.email || "ChatGPT account"}</option>)}
			</select>
			: active.email || "Connected"
		: ui.status.pending ? "Waiting for browser sign-in…" : ui.status.available ? "Not connected" : "Sign-in needs the desktop app";
	return <SubscriptionRow icon="chatgpt" name="ChatGPT" status={status} testid="chatgpt-connection"
		control={<ActionButton connected={!!active} testid={active ? undefined : "chatgpt-login"}
			disabled={!ui.status.available || ui.busy || ui.status.pending}
			onClick={() => active ? ui.manage(active.id) : ui.connect()} />}>
		{ui.inlineError && <p role="alert" className="text-xs text-error">{ui.inlineError}</p>}
		{ui.warning && <div role="alert" data-testid="chatgpt-revocation-warning" className="rounded-sm border border-border px-3 py-2 text-xs text-muted-foreground">{ui.warning}<button type="button" className="ml-2 cursor-pointer underline underline-offset-2" onClick={ui.dismissWarning}>Dismiss</button></div>}
		{active && <Usage providerId="chatgpt" />}
	</SubscriptionRow>;
}

function NativeRow({ providerId }: { providerId: NativeSubscriptionProviderId }) {
	const ui = useNativeSubscriptionUI();
	const descriptor = NATIVE_SUBSCRIPTIONS.find((p) => p.providerId === providerId)!;
	const status = ui.statuses.find((s) => s.providerId === providerId) ?? emptySubscriptionStatus(providerId);
	const line = status.pending ? "Waiting for sign-in…"
		: status.connected ? "Connected"
		: status.connectionId ? "Needs attention"
		: status.available ? "Not connected" : "Sign-in needs the desktop app";
	return <SubscriptionRow icon={providerId} name={descriptor.label} status={line} testid={`${providerId}-connection`}
		control={<ActionButton connected={!!status.connectionId}
			disabled={ui.busy || !status.available || ui.statuses.some((s) => s.pending)}
			onClick={() => ui.open(providerId)} />}>
		{status.error && <p role="alert" className="text-xs text-error">{status.error}</p>}
		{status.connected && <Usage providerId={providerId} />}
	</SubscriptionRow>;
}

export function SubscriptionList() {
	return <div data-testid="subscription-connections">
		<ChatGPTRow />
		<ClaudeCodeInstallationStatus />
		{NATIVE_SUBSCRIPTIONS.map((p) => <NativeRow key={p.providerId} providerId={p.providerId} />)}
	</div>;
}
