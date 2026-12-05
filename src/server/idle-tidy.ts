import { isTurnRunning } from "./turn-liveness.ts";

/**
 * IDLE TIDY (owner, 2026-12-05). Once a session has waited
 * compaction.idleMinutes (default 30) after its last turn settled, it is
 * tidied up in the background:
 *
 *   - graph extraction runs on whatever teacher prose is still uncovered,
 *     even below the chunk budget (teaching sessions, graph switch on);
 *   - the memory worker processes whatever is past its watermark, even
 *     below its chunk budget (not intake, memory auto-update on);
 *   - compaction runs when the projected context is over
 *     compaction.idleThresholdTokens (default 100k), or the main effective
 *     threshold if that is lower. Same cut and kept tail as always.
 *
 * Each step decides from the session's own state whether there is work, so
 * tidying a session twice does nothing the second time.
 *
 * The timer is armed at turn settle (after keep-warm, whose 30-minute
 * window the default delay matches) and replaced by every later settle. A
 * timer that fires while a turn runs does nothing: that turn's settle arms
 * a new one. Fired sessions go through ONE queue, one session at a time.
 *
 * Restart catch-up: the first session-list request in a process walks the
 * sessions active in the last CATCH_UP_DAYS days. A session idle long enough is
 * queued; one still inside its idle window gets a timer for the rest.
 *
 * The work itself (extraction, memory, compaction wiring) is installed by
 * chat-handler, the composition root, so this module imports none of it.
 * State lives on globalThis: Next route modules can be separate instances.
 */

/** How far back the restart catch-up looks (owner: 7 days). */
const CATCH_UP_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface IdleTidySettings {
	idleTidy: boolean;
	idleMinutes: number;
}

export interface IdleTidyWork {
	/** The compaction section, read fresh. */
	settings(): IdleTidySettings;
	/** Sessions with their last-activity stamp (ChatSummary.updatedAt). */
	listChats(): ReadonlyArray<{ id: string; updatedAt: string }>;
	/** Tidy one session; must not reject. */
	tidy(chatId: string): Promise<void>;
}

interface IdleTidyState {
	work?: IdleTidyWork;
	timers: Map<string, ReturnType<typeof setTimeout>>;
	queue: string[];
	draining: boolean;
	caughtUp: boolean;
}
const g = globalThis as typeof globalThis & { __lhIdleTidy?: IdleTidyState };
function state(): IdleTidyState {
	return (g.__lhIdleTidy ??= { timers: new Map(), queue: [], draining: false, caughtUp: false });
}

function clearTimer(chatId: string): void {
	const s = state();
	const timer = s.timers.get(chatId);
	if (timer !== undefined) clearTimeout(timer);
	s.timers.delete(chatId);
}

function schedule(chatId: string, delayMs: number): void {
	const s = state();
	clearTimer(chatId);
	const timer = setTimeout(() => {
		if (s.timers.get(chatId) === timer) s.timers.delete(chatId);
		enqueue(chatId);
	}, Math.max(0, delayMs));
	// Never keep the process alive for a tidy.
	(timer as { unref?: () => void }).unref?.();
	s.timers.set(chatId, timer);
}

function enqueue(chatId: string): void {
	const s = state();
	if (!s.queue.includes(chatId)) s.queue.push(chatId);
	void drain();
}

async function drain(): Promise<void> {
	const s = state();
	if (s.draining) return;
	s.draining = true;
	try {
		for (let chatId = s.queue.shift(); chatId !== undefined; chatId = s.queue.shift()) {
			const work = s.work;
			if (!work || !work.settings().idleTidy) continue;
			// Not idle after all: the running turn's settle re-arms.
			if (isTurnRunning(chatId)) continue;
			try {
				await work.tidy(chatId);
			} catch (err) {
				console.error(`[chat ${chatId}] idle tidy failed:`, err);
			}
		}
	} finally {
		s.draining = false;
	}
}

/** Start (or restart) the session's idle countdown. Called at turn settle. */
export function armIdleTidy(chatId: string): void {
	if (process.env.NODE_ENV === "test") return;
	const work = state().work;
	if (!work) return;
	const settings = work.settings();
	if (!settings.idleTidy) {
		clearTimer(chatId);
		return;
	}
	schedule(chatId, settings.idleMinutes * 60_000);
}

/** Drop the session's countdown and queue slot (session deleted). */
export function discardIdleTidy(chatId: string): void {
	clearTimer(chatId);
	const queue = state().queue;
	const index = queue.indexOf(chatId);
	if (index !== -1) queue.splice(index, 1);
}

/** Install the work (chat-handler, at module load). No side effect beyond
 *  that: Next loads server modules in worker processes that serve no
 *  requests, so the catch-up waits for a real request. */
export function installIdleTidy(work: IdleTidyWork): void {
	if (process.env.NODE_ENV === "test") return;
	state().work = work;
}

/** The restart catch-up, once per process. Called from the session-list
 *  route (GET /api/chats), which the app fetches as soon as it opens: only
 *  the process that serves the app runs it. */
export function startIdleTidyCatchUp(): void {
	if (process.env.NODE_ENV === "test") return;
	const s = state();
	const work = s.work;
	if (!work || s.caughtUp) return;
	s.caughtUp = true;
	try {
		const settings = work.settings();
		if (!settings.idleTidy) return;
		const now = Date.now();
		const idleMs = settings.idleMinutes * 60_000;
		let queued = 0;
		let armed = 0;
		for (const chat of work.listChats()) {
			if (s.timers.has(chat.id)) continue; // a settle in this process already armed it
			const at = Date.parse(chat.updatedAt);
			if (!Number.isFinite(at)) continue;
			const elapsed = now - at;
			if (elapsed > CATCH_UP_DAYS * DAY_MS) continue;
			if (elapsed >= idleMs) {
				enqueue(chat.id);
				queued++;
			} else {
				schedule(chat.id, idleMs - elapsed);
				armed++;
			}
		}
		console.info(`[idle tidy] catch-up: ${queued} session(s) queued, ${armed} armed`);
	} catch (err) {
		console.error("[idle tidy] catch-up failed:", err);
	}
}
