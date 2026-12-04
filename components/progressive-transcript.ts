"use client";

import { startTransition, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

/** Older transcript rows mounted per idle slot while a session fills in. */
const FILL_BATCH = 4;
/** An idle slot is not guaranteed while a turn streams; fill anyway after this. */
const FILL_IDLE_TIMEOUT_MS = 100;

/**
 * Which transcript rows are mounted (session-switch speed, owner 2026-12-05).
 *
 * Mounting a long session at once (hundreds of rows, thousands of formulas)
 * blocked the switch for seconds. A session now opens with only its newest
 * learner turn mounted; older rows mount upward in small batches in idle
 * time, newest first, without remounting rows already shown. `from` is the
 * first mounted message index (0 = everything).
 *
 * Anything that looks up old rows in the DOM must call `revealAll` first:
 * in-session find, citation jumps, `#message` anchors. It mounts the rest
 * synchronously, so the lookup that follows finds them.
 */
export function useProgressiveTranscript(newestTurnFrom: number): { from: number; revealAll: () => void } {
	const [from, setFrom] = useState(() => Math.max(0, newestTurnFrom));

	// A `#message` anchor targets a row that may be older than the newest
	// turn: mount everything before the first paint.
	useLayoutEffect(() => {
		if (window.location.hash) setFrom(0);
	}, []);

	useEffect(() => {
		if (from <= 0) return;
		const fill = () => startTransition(() => setFrom((current) => Math.max(0, current - FILL_BATCH)));
		if (typeof window.requestIdleCallback === "function") {
			const handle = window.requestIdleCallback(fill, { timeout: FILL_IDLE_TIMEOUT_MS });
			return () => window.cancelIdleCallback(handle);
		}
		const handle = window.setTimeout(fill, 16);
		return () => window.clearTimeout(handle);
	}, [from]);

	const revealAll = useCallback(() => {
		flushSync(() => setFrom(0));
	}, []);

	return { from, revealAll };
}
