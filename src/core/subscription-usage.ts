import type { SubscriptionUsageReading, SubscriptionUsageWindow } from "./contracts/subscriptions.ts";

const isDate = (value: unknown): value is string => typeof value === "string"
	&& /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));

/** Validate and project a reading from disk, HTTP, or IPC. */
export function parseSubscriptionUsage(value: unknown): SubscriptionUsageReading | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const { observedAt, windows: raw } = value as Record<string, unknown>;
	if (!isDate(observedAt) || !Array.isArray(raw) || !raw.length) return null;
	const windows: SubscriptionUsageWindow[] = [];
	for (const value of raw) {
		if (!value || typeof value !== "object" || Array.isArray(value)) return null;
		const { label, utilization, resetsAt, detail } = value as Record<string, unknown>;
		if (typeof label !== "string" || !label.trim()
			|| (utilization !== null && (typeof utilization !== "number" || !Number.isFinite(utilization) || utilization < 0 || utilization > 100))
			|| (resetsAt !== null && !isDate(resetsAt))
			|| (detail !== undefined && detail !== null && typeof detail !== "string")) return null;
		windows.push({ label, utilization, resetsAt, ...(detail !== undefined ? { detail } : {}) });
	}
	return { windows, observedAt };
}
