import fs from "node:fs";
import path from "node:path";
import { SUBSCRIPTION_USAGE_FILE } from "../../config.ts";
import { emit } from "../core/events.ts";
import { parseSubscriptionUsage } from "../core/subscription-usage.ts";
import type { SubscriptionUsageReading, SubscriptionUsageWindow } from "../core/contracts/subscriptions.ts";
import { writeFileAtomicSync } from "../store/atomic-write.ts";

type Provider = "chatgpt" | "xai";
const CODEX_WINDOWS = [["primary", "Current session"], ["secondary", "This week"]] as const;
const RATE_WINDOWS = [["requests", "Requests"], ["tokens", "Tokens"]] as const;
const MILLIS = { d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1 };

function number(value: string | undefined): number | null {
	if (!value || !/^\d+(?:\.\d+)?$/.test(value)) return null;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : null;
}
function duration(value: string | undefined): number {
	if (!value || !/^(?:\d+(?:\.\d+)?(?:ms|[dhms]))+$/.test(value)) return NaN;
	let millis = 0;
	for (const [, amount, unit] of value.matchAll(/(\d+(?:\.\d+)?)(ms|[dhms])/g)) millis += Number(amount) * MILLIS[unit as keyof typeof MILLIS];
	return millis;
}
function iso(time: number): string | null {
	const date = new Date(time);
	return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
function windowLength(minutes: number): string {
	if (minutes % 1440 === 0) return minutes / 1440 + "-day window";
	if (minutes % 60 === 0) return minutes / 60 + "-hour window";
	return minutes + "-minute window";
}

function readHeaders(headers: Record<string, string>): SubscriptionUsageReading | null {
	const now = Date.now();
	const lower = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value.trim()]));
	const windows: SubscriptionUsageWindow[] = [];
	for (const [kind, label] of CODEX_WINDOWS) {
		const prefix = "x-codex-" + kind;
		const used = number(lower.get(prefix + "-used-percent"));
		if (used === null) continue;
		const seconds = number(lower.get(prefix + "-reset-after-seconds"));
		const timestamp = number(lower.get(prefix + "-reset-at"));
		const minutes = number(lower.get(prefix + "-window-minutes"));
		// Window length is descriptive; only reset headers determine the next reset.
		const resetsAt = (timestamp === null ? null : iso(timestamp * 1000))
			?? (seconds === null ? null : iso(now + seconds * 1000));
		windows.push({ label, utilization: Math.min(100, used), resetsAt, ...(minutes ? { detail: windowLength(minutes) } : {}) });
	}
	for (const [kind, label] of RATE_WINDOWS) {
		const limit = number(lower.get("x-ratelimit-limit-" + kind));
		const remaining = number(lower.get("x-ratelimit-remaining-" + kind));
		if (limit === null || remaining === null || !Number.isSafeInteger(limit) || !Number.isSafeInteger(remaining)) continue;
		const used = Math.max(0, limit - remaining);
		windows.push({
			label, utilization: limit > 0 ? used / limit * 100 : null,
			resetsAt: iso(now + duration(lower.get("x-ratelimit-reset-" + kind))),
			detail: used + " of " + limit,
		});
	}
	return windows.length ? { windows, observedAt: new Date(now).toISOString() } : null;
}

function readStore(): Record<string, unknown> {
	try {
		return fields(JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ SUBSCRIPTION_USAGE_FILE, "utf8")));
	} catch { return {}; }
}
function fields(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function readSubscriptionUsage(provider: Provider, accountId = ""): SubscriptionUsageReading | null {
	const stored = readStore();
	const accounts = fields(stored.chatgpt);
	const value = provider === "xai" ? stored.xai : Object.hasOwn(accounts, accountId) ? accounts[accountId] : null;
	return parseSubscriptionUsage(value);
}

/** Persist only the projected windows, never the original headers or credentials. */
export function recordSubscriptionUsage(provider: Provider, headers: Record<string, string>, accountId = ""): void {
	try {
		const reading = readHeaders(headers);
		if (!reading) return;
		const stored = readStore();
		if (provider === "chatgpt") stored.chatgpt = { ...fields(stored.chatgpt), [accountId]: reading };
		else stored.xai = reading;
		fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(SUBSCRIPTION_USAGE_FILE), { recursive: true });
		writeFileAtomicSync(SUBSCRIPTION_USAGE_FILE, JSON.stringify(stored, null, "\t"));
		emit("subscription-usage-changed", {});
	} catch (error) {
		console.error("Could not save the subscription usage reading:", error);
	}
}
