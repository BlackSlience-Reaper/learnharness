import fs from "node:fs";
import path from "node:path";
import { CLAUDE_CODE_USAGE_FILE } from "../../../config.ts";
import type { ClaudeCodeUsage, ClaudeCodeUsageWindow } from "../../core/contracts/claude-code.ts";
import { writeFileAtomicSync } from "../../store/atomic-write.ts";

/**
 * Claude plan usage from the `rate_limit_event` lines a Claude Code turn prints.
 * The CLI reads the anthropic-ratelimit-unified-* response headers into
 * `rate_limit_info.unifiedWindows`; LearnHarness keeps the latest reading in
 * the data folder so Settings can show it, even after a restart.
 */

/** `seven_day_overage_included` is the per-model weekly bucket: Fable. */
const FABLE = "Fable";

function window(value: unknown): ClaudeCodeUsageWindow | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const fields = value as Record<string, unknown>;
	if (typeof fields.utilization !== "number" || !Number.isFinite(fields.utilization)) return null;
	if (typeof fields.resetsAt !== "number" || !Number.isFinite(fields.resetsAt)) return null;
	const resetsAt = new Date(fields.resetsAt * 1000);
	if (Number.isNaN(resetsAt.getTime())) return null;
	// The CLI reports a fraction of the window (0-1; above 1 past the cap).
	return { utilization: Math.min(100, Math.max(0, fields.utilization * 100)), resetsAt: resetsAt.toISOString() };
}

/** The windows a `rate_limit_info` carries; null when it has none. */
export function parseRateLimitInfo(info: unknown): ClaudeCodeUsage | null {
	if (!info || typeof info !== "object" || Array.isArray(info)) return null;
	const windows = (info as Record<string, unknown>).unifiedWindows;
	if (!windows || typeof windows !== "object" || Array.isArray(windows)) return null;
	const fields = windows as Record<string, unknown>;
	const fable = window(fields.seven_day_overage_included);
	const usage: ClaudeCodeUsage = {
		fiveHour: window(fields.five_hour),
		sevenDay: window(fields.seven_day),
		models: fable ? [{ name: FABLE, ...fable }] : [],
	};
	return usage.fiveHour || usage.sevenDay || usage.models.length > 0 ? usage : null;
}

function isWindow(value: unknown): value is ClaudeCodeUsageWindow {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const v = value as Record<string, unknown>;
	return typeof v.utilization === "number" && Number.isFinite(v.utilization)
		&& typeof v.resetsAt === "string" && !Number.isNaN(Date.parse(v.resetsAt));
}

/** The saved reading, or null when there is none or the file is unreadable. */
export function readClaudeUsage(): ClaudeCodeUsage | null {
	let value: unknown;
	try { value = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ CLAUDE_CODE_USAGE_FILE, "utf8")); } catch { return null; }
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const v = value as Record<string, unknown>;
	const fiveHour = isWindow(v.fiveHour) ? v.fiveHour : null;
	const sevenDay = isWindow(v.sevenDay) ? v.sevenDay : null;
	const models = Array.isArray(v.models)
		? v.models.filter((row): row is ClaudeCodeUsage["models"][number] => isWindow(row) && typeof (row as { name?: unknown }).name === "string")
		: [];
	return fiveHour || sevenDay || models.length > 0 ? { fiveHour, sevenDay, models } : null;
}

/** Saves the windows of one `rate_limit_info`. A window the event leaves out
 * (Fable after a turn on another model) keeps its earlier reading. */
export function recordRateLimitInfo(info: unknown): void {
	const next = parseRateLimitInfo(info);
	if (!next) return;
	const previous = readClaudeUsage();
	const usage: ClaudeCodeUsage = {
		fiveHour: next.fiveHour ?? previous?.fiveHour ?? null,
		sevenDay: next.sevenDay ?? previous?.sevenDay ?? null,
		models: [...next.models, ...(previous?.models ?? []).filter((row) => !next.models.some((model) => model.name === row.name))],
	};
	try {
		fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(CLAUDE_CODE_USAGE_FILE), { recursive: true });
		writeFileAtomicSync(CLAUDE_CODE_USAGE_FILE, JSON.stringify(usage, null, "\t"));
	} catch (error) {
		console.error("Could not save the Claude Code usage reading:", error);
	}
}
