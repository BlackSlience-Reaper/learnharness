/**
 * /api/memory/intake-lock — the intake lock's live state (server/memory.ts
 * intakeLockState): teaching and practice stay closed while memory is on,
 * the model slots are saved and the whole memory is empty.
 *
 *   GET  → 200 { locked, resumeChatId, composerLocked }: resumeChatId is the
 *          latest intake session that never saved anything, or null;
 *          composerLocked is true once the learner has closed the quick
 *          identity check while locked.
 *   POST → 200 (the same shape): the learner closed the quick identity check.
 *          Stored in the settings record (memory.intakeCheckDismissed), so
 *          composers stay locked across restarts until an intake saves.
 *
 * The lock screen re-reads it when memory or settings change.
 */

import { dismissIntakeCheck, intakeLockState } from "@/src/server";

export const dynamic = "force-dynamic";

export function GET() {
	return Response.json(intakeLockState());
}

export function POST() {
	return Response.json(dismissIntakeCheck());
}
