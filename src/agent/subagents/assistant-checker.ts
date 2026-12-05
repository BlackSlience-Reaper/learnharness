import { randomUUID } from "node:crypto";
import type { PiEngine } from "../models.ts";
import { runTeachingAssistant, type TeachingAssistantRun } from "./teaching-assistant.ts";
import { runTeacherCorrection, type TeacherCorrection, type TeacherCorrectionRun } from "./teacher-correction.ts";
import {
	applyCorrectionEdits,
	assistantCacheLifetime,
	assistantCheckView,
	assistantCorrectionNoteText,
	LEARNER_COMMENT_CORRECTION_HEADER,
	learnerComments,
	assistantPromptBudget,
	assistantRedoNoteText,
	assistantSteerId,
	buildAssistantCheckRequest,
	buildAssistantCheckSteer,
	checkAnchorOf,
	checkFindings,
	correctionTargetsText,
	findingSeverity,
	hasLearnerVisibleOutput,
	lastCheckedId,
	locateRenderFailures,
	messagesSinceLearner,
	redoDelivered,
	redoOwed,
	redosOf,
	renderFailureKey,
	ridesNextTurn,
	serializeForAssistant,
	turnEndedBadly,
	type AssistantCheckView,
	type AssistantPromptBase,
	type RenderFailure,
} from "../../core/assistant-check.ts";
import type { AssistantCheck, AssistantFinding, AssistantRedo, CallUsage } from "../../core/contracts/chat.ts";
import { emit } from "../../core/events.ts";
import { hasUnresolvedQuestion, type LhMarkerMessage, type LhMessage } from "../../core/native-messages.ts";
import type { ChatStore } from "../../core/ports.ts";

/**
 * THE TEACHING ASSISTANT'S CHECK, the service half: when a check runs, and
 * what happens to what it finds.
 *
 * Two things make a check: a teaching or practice turn settling (the
 * assistant model reviews it), and the learner's app reporting a block it
 * could not render. A render failure is a fact the app recorded, so it is
 * not reviewed: it becomes a check of its own, an error, and its redo starts
 * at once (owner, 2026-12-05: waiting for the review behind it took a minute
 * and more). A report that arrives while a turn is running waits for that
 * turn to settle (the block may not be in the record yet); one that arrives
 * later is handled the moment it arrives, even while a review is running.
 * The review is not told of the failures and its own render findings are
 * dropped. One review runs per session at a time; turns that settle
 * meanwhile are merged and reviewed after it.
 *
 * Outcomes, by each finding's severity (owner, 2026-12-05):
 *   error → redone at once, with no limit; only a connection that allows no
 *     automatic turn stops it (it then waits on the card like a warning).
 *   warning → the card: Redo now or Dismiss.
 *   tip → the card: Redo now, Redo next turn or Dismiss.
 * A redo "now" is a note to the teacher through the wake pipeline (an
 * `assistant-check` marker): it rides the run already going, or wakes the
 * teacher. With a question open the teacher cannot take a turn, so the redo
 * is a side correction instead: the conversation's model rewrites the broken
 * parts in place (agent/subagents/teacher-correction.ts) and the question
 * stays open; a note saying what changed rides the next learner-started turn.
 * "Redo next turn" is a note that rides the next learner-started turn.
 * Render failures need no model of the assistant's: they reach the teacher
 * even when the assistant model is unavailable or its call fails.
 *
 * Layering: nothing here imports src/server. The engine, turn liveness and
 * the wake pipeline are injected by src/server/assistant-check.ts.
 */

export type AssistantEngineResult =
	| { ok: true; engine: PiEngine; modelId: string; usageAdmitted: () => boolean }
	| { ok: false; status: 503; body: unknown };

export interface AssistantCheckerDeps {
	chatStore: Pick<ChatStore, "getChat" | "updateAssistantChecks" | "appendTurnUsage" | "saveMessages">;
	engineFor: () => Promise<AssistantEngineResult>;
	/** The conversation's own model, for a side correction. `background`: an
	 *  automatic redo (an error), not a learner's click. */
	correctionEngineFor: (chatId: string, background: boolean) => Promise<AssistantEngineResult>;
	isTurnRunning: (chatId: string) => boolean;
	/** Whether an automatic teacher turn may start for this session now. */
	automaticAllowed: (chatId: string) => boolean;
	/** Hand a note to the wake pipeline. Resolves once it is in the transcript. */
	deliver: (steer: LhMarkerMessage) => Promise<void>;
	/** The model call (tests script it). */
	run?: (run: TeachingAssistantRun) => Promise<AssistantFinding[]>;
	/** The side correction's model call. */
	correct?: (run: TeacherCorrectionRun) => Promise<TeacherCorrection>;
	now?: () => string;
	newId?: () => string;
}

export interface AssistantChecker {
	/** A turn settled; `turnIds` are the messages it added. Failures reported
	 *  while it ran are handled at once; the review starts after `graceMs`.
	 *  Resolves when the review (and anything queued behind it) is done. Never rejects. */
	turnSettled(chatId: string, turnIds: readonly string[], graceMs?: number): Promise<void>;
	/** The learner's app could not render these: each becomes an error whose
	 *  redo starts at once, unless a turn is running (its settling handles
	 *  them). Never rejects. */
	renderFailures(chatId: string, failures: readonly RenderFailure[]): Promise<void>;
	/** A turn is starting: queue again any "now" note that never reached the
	 *  transcript (a restart, a refused wake) and, when the learner started
	 *  it, the notes that ride the next turn. */
	restoreRepairs(chatId: string, learnerTurn: boolean): void;
	/** The session's cards, dismissed findings left out. Null when the session is gone. */
	list(chatId: string): AssistantCheckView[] | null;
	/** Hide one finding. `busy` while its redo is on the way to the teacher. */
	dismiss(chatId: string, checkId: string, finding: number): "ok" | "busy" | "not_found";
	/** The learner asked for one finding to be redone. `send`: the
	 *  connection allows no automatic turn and nothing else can carry it, so
	 *  the client sends it as the learner's own message. */
	redo(chatId: string, checkId: string, finding: number, when: "now" | "next-turn"): Promise<"ok" | "send" | "busy" | "not_found">;
	/** The learner clicked a figure in `messageId` and asked for a change: a
	 *  check of its own (`origin: "learner"`), redone at once like a click on
	 *  Redo now. `send`: as for redo. */
	comment(chatId: string, input: LearnerFigureComment): Promise<"ok" | "send" | "not_found">;
}

export interface LearnerFigureComment {
	/** The assistant message the figure is in. */
	messageId: string;
	/** The learner's words. */
	comment: string;
	figure: { language: string; source: string; location: string };
}

interface CheckRequest { turnIds: string[] }
interface ChatState {
	/** Reported failures not yet handled, by fingerprint and reported message. */
	failures: Map<string, RenderFailure>;
	pending?: CheckRequest;
	run?: { controller: AbortController; done: Promise<void> };
	/** The last check's prompt, which the next check continues while the provider
	 *  still caches it (core/assistant-check.ts buildAssistantCheckRequest).
	 *  Memory only: after a restart the first check starts a fresh prompt. */
	base?: AssistantPromptBase;
	/** Side corrections run one at a time: each edits the same messages. */
	corrections?: Promise<void>;
}
interface AssistantCheckGlobal { __lhAssistantChecks?: Map<string, ChatState> }
/** Shared across module instances (Next compiles each route entry separately). */
const states = (): Map<string, ChatState> => ((globalThis as typeof globalThis & AssistantCheckGlobal).__lhAssistantChecks ??= new Map());

function stateOf(chatId: string): ChatState {
	let state = states().get(chatId);
	if (!state) states().set(chatId, state = { failures: new Map() });
	return state;
}

/** Cancel a session's check and forget its reported failures (session deletion, a move). */
export function abortAssistantCheck(chatId: string): boolean {
	const state = states().get(chatId);
	states().delete(chatId);
	if (!state?.run) return false;
	state.run.controller.abort();
	return true;
}

/** How long a settled turn's review waits before it starts, off the settle
 *  path. The review is silent, so the wait costs the learner nothing; render
 *  failures do not wait for it. */
export const ASSISTANT_CHECK_GRACE_MS = 3000;

/** Resolves after `ms`, or at once when the signal aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (ms <= 0 || signal.aborted) return resolve();
		const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
		const timer = setTimeout(done, ms);
		signal.addEventListener("abort", done, { once: true });
	});
}

const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === "AbortError";

export function createAssistantChecker(deps: AssistantCheckerDeps): AssistantChecker {
	const now = deps.now ?? (() => new Date().toISOString());
	const newId = deps.newId ?? (() => `ac_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`);
	const run = deps.run ?? runTeachingAssistant;
	const correct = deps.correct ?? runTeacherCorrection;

	/** Save a check and start the redo of its errors. */
	async function saveCheck(chatId: string, anchor: string, findings: AssistantFinding[], failureKeys: readonly string[]): Promise<void> {
		const id = newId();
		const errors = findings.flatMap((finding, index) => findingSeverity(finding) === "error" ? [index] : []);
		// No limit for errors; only a connection that allows no automatic turn stops them.
		const manual: AssistantCheck["manual"] = errors.length > 0 && !deps.automaticAllowed(chatId) ? "background-off" : undefined;
		const check: AssistantCheck = {
			id, messageId: anchor, at: now(), findings,
			...(failureKeys.length > 0 ? { failureKeys: [...failureKeys] } : {}),
			...(manual ? { manual } : {}),
		};
		if (deps.chatStore.updateAssistantChecks(chatId, (checks) => [...checks, check]) === null) return;
		emit("assistant-checks-changed", { chatId });
		if (errors.length > 0 && !manual) await startRedo(chatId, id, errors, "now", true);
	}

	/** The reported render failures not handled yet: one check, each failure
	 *  an error, its redo started at once. No model call. `turnIds`: the turn
	 *  that just settled, when a settle calls this. */
	async function fixFailures(chatId: string, turnIds: readonly string[]): Promise<void> {
		const state = stateOf(chatId);
		if (state.failures.size === 0) return;
		const record = deps.chatStore.getChat(chatId);
		if (!record || record.kind === "intake") { state.failures.clear(); return; }
		// A report that arrives while a turn runs waits for that turn to settle:
		// the block it names may not be in the record yet.
		const live = deps.isTurnRunning(chatId);
		if (live && turnIds.length === 0) return;
		// Where a reported block may be: what the teacher said since the learner
		// spoke, and the settled turn, in record order.
		const requested = new Set(turnIds);
		const since = new Set(messagesSinceLearner(record.messages).map((message) => message.id));
		const recent = record.messages.filter((message) => since.has(message.id) || requested.has(message.id));
		const handled = new Set((record.assistantChecks ?? []).flatMap((check) => check.failureKeys ?? []));
		const reported = [...state.failures.entries()];
		const located = locateRenderFailures(reported.map(([, failure]) => failure), recent);
		const fresh = located.filter((entry) => !handled.has(entry.key));
		// What this settles: with no turn running, every report (placed and
		// handled or fixed below, or not the teacher's at all, like a side
		// answer's block). While a turn runs, only the ones it could place: an
		// unplaced report may be that turn's, so it stays.
		const squashed = (text: string) => text.replace(/\s+/g, "");
		const placedSources = new Set(located.map((entry) => squashed(entry.failure.source)));
		for (const [key, failure] of reported) {
			if (!live || placedSources.has(squashed(failure.source))) state.failures.delete(key);
		}
		if (fresh.length === 0) return;
		// The card sits under the message that holds the (last) block.
		const anchor = fresh.at(-1)?.messageId ?? checkAnchorOf(recent);
		if (!anchor) return;
		await saveCheck(chatId, anchor, checkFindings(fresh.map((entry) => entry.failure), []), fresh.map((entry) => entry.key));
	}

	/** The assistant model's review of settled turns. Render failures are not
	 *  its business (fixFailures): it is not told of them, and its own render
	 *  findings are dropped. */
	async function review(chatId: string, request: CheckRequest, signal: AbortSignal): Promise<void> {
		const state = stateOf(chatId);
		const record = deps.chatStore.getChat(chatId);
		if (!record || record.kind === "intake") return;
		const requested = new Set(request.turnIds);
		const checked = record.messages.filter((message) => requested.has(message.id));
		if (checked.length === 0 || turnEndedBadly(checked) || !hasLearnerVisibleOutput(checked)) return;
		const anchor = checkAnchorOf(checked);
		if (!anchor) return;

		const resolved = await deps.engineFor();
		if (!resolved.ok) {
			console.info(`[chat ${chatId}] teaching assistant skipped — ${JSON.stringify(resolved.body)}`);
			return;
		}
		let findings: AssistantFinding[] = [];
		const steps: CallUsage[] = [];
		const checkedIds = new Set(checked.map((message) => message.id));
		const sentAt = Date.parse(now());
		const prompt = buildAssistantCheckRequest({
			kind: record.kind, messages: record.messages, checkedIds, failures: [], base: state.base, now: sentAt,
			budgetTokens: assistantPromptBudget((resolved.engine.model as { contextWindow?: number } | undefined)?.contextWindow),
		});
		try {
			findings = await run({
				...prompt,
				engine: resolved.engine,
				modelId: resolved.modelId,
				signal,
				chatId,
				onUsage: (usage) => steps.push(...usage),
			});
		} catch (error) {
			if (isAbort(error) || signal.aborted) throw error;
			console.error(`[chat ${chatId}] teaching assistant failed:`, error);
		} finally {
			// What the calls wrote to the prompt cache is there whether or not a
			// review came of it. Nothing written: a fresh prompt leaves nothing to
			// continue from; a continued one leaves the earlier prompt as it was.
			const lifetimeMs = assistantCacheLifetime(steps);
			const lastId = lastCheckedId(record.messages, checkedIds);
			if (lifetimeMs !== null && lastId) state.base = { text: prompt.prompt, lastId, sentAt, lifetimeMs };
			else if (prompt.cachedPrefixLength === undefined) state.base = undefined;
			// Money was spent whether or not a review came of it.
			if (steps.length > 0 && resolved.usageAdmitted()) {
				try {
					deps.chatStore.appendTurnUsage(chatId, { id: `acu_${randomUUID()}`, kind: "assistant-check", messageId: anchor, at: now(), model: resolved.modelId, steps });
					emit("record-changed", { chatId }); // an open chat refreshes its cost
				} catch { /* the session was deleted: no usage destination */ }
			}
		}
		if (signal.aborted) return;
		const all = checkFindings([], findings.filter((finding) => finding.category !== "render"));
		if (all.length === 0) return;
		await saveCheck(chatId, anchor, all, []);
	}

	function sendNote(chatId: string, checkId: string, redo: AssistantRedo, failureKeys?: readonly string[]): void {
		if (!redo.steerId || !redo.content) return;
		void deps.deliver(buildAssistantCheckSteer(chatId, checkId, redo.steerId, redo.content, failureKeys)).then(
			() => emit("assistant-checks-changed", { chatId }), // waiting → fixed
			(error) => console.error(`[chat ${chatId}] teaching assistant note was not delivered:`, error),
		);
	}

	/** Add a redo to a check (or change one) and announce it. */
	function saveRedo(chatId: string, checkId: string, redo: AssistantRedo): boolean {
		const saved = deps.chatStore.updateAssistantChecks(chatId, (checks) => checks.map((check) => {
			if (check.id !== checkId) return check;
			const redos = redosOf(check);
			const at = redos.findIndex((entry) => entry.id === redo.id);
			return { ...check, redos: at === -1 ? [...redos, redo] : redos.map((entry, index) => index === at ? redo : entry) };
		}));
		if (saved === null) return false;
		emit("assistant-checks-changed", { chatId });
		return true;
	}

	/** Redo some of a check's findings. `background`: an automatic redo (an
	 *  error) rather than a learner's click. */
	async function startRedo(chatId: string, checkId: string, indexes: readonly number[], when: "now" | "next-turn", background: boolean): Promise<"ok" | "send" | "not_found"> {
		const record = deps.chatStore.getChat(chatId);
		const check = record?.assistantChecks?.find((entry) => entry.id === checkId);
		if (!record || !check) return "not_found";
		const findings = indexes.map((index) => check.findings[index]).filter((finding): finding is AssistantFinding => !!finding);
		if (findings.length === 0) return "not_found";
		const redoId = `r_${Math.max(0, ...redosOf(check).map((entry) => Number.parseInt(entry.id.slice(2), 10) || 0)) + 1}`;
		const base = { id: redoId, findings: [...indexes], at: now() };
		const steerId = assistantSteerId(checkId, redoId);
		if (when === "next-turn") {
			saveRedo(chatId, checkId, { ...base, via: "next-turn", steerId, content: assistantRedoNoteText({ kind: record.kind, findings, when }) });
			return "ok";
		}
		const running = deps.isTurnRunning(chatId);
		if (!running && hasUnresolvedQuestion(record.messages)) {
			saveRedo(chatId, checkId, { ...base, via: "correction", correction: { state: "running" } });
			const state = stateOf(chatId);
			const previous = state.corrections ?? Promise.resolve();
			const next = previous.then(() => runCorrection(chatId, checkId, redoId, findings, background));
			state.corrections = next.catch(() => undefined);
			void next.catch((error) => console.error(`[chat ${chatId}] side correction failed:`, error));
			return "ok";
		}
		// A click while the connection allows no automatic turn: nothing may
		// carry a hidden note, so the learner sends it.
		if (!background && !deps.automaticAllowed(chatId)) return "send";
		const redo: AssistantRedo = { ...base, via: "now", steerId, content: assistantRedoNoteText({ kind: record.kind, findings, when }) };
		if (saveRedo(chatId, checkId, redo)) sendNote(chatId, checkId, redo, check.failureKeys);
		return "ok";
	}

	/** The side correction: the conversation's model rewrites the broken parts
	 *  of the teacher's messages since the learner spoke, in place. */
	async function runCorrection(chatId: string, checkId: string, redoId: string, findings: readonly AssistantFinding[], background: boolean): Promise<void> {
		const learner = learnerComments(findings);
		const failed = (error: string) => {
			const check = deps.chatStore.getChat(chatId)?.assistantChecks?.find((entry) => entry.id === checkId);
			const redo = check && redosOf(check).find((entry) => entry.id === redoId);
			if (redo) saveRedo(chatId, checkId, { ...redo, correction: { state: "failed", error } });
		};
		const resolved = await deps.correctionEngineFor(chatId, background);
		if (!resolved.ok) { failed(`model unavailable: ${JSON.stringify(resolved.body)}`); return; }
		const record = deps.chatStore.getChat(chatId);
		const anchor = record?.assistantChecks?.find((entry) => entry.id === checkId)?.messageId;
		if (!record || !anchor) return;
		const since = new Set(messagesSinceLearner(record.messages).map((message) => message.id));
		const { earlier } = serializeForAssistant(record.messages, since);
		const prompt = [
			`Earlier conversation (context only):\n\n${earlier || "(none)"}`,
			`Your messages since the learner last spoke (the targets):\n\n${correctionTargetsText(record.messages) || "(none)"}`,
			`${learner ? LEARNER_COMMENT_CORRECTION_HEADER : "Problems the teaching assistant found:"}\n\n${assistantRedoNoteText({ kind: record.kind, findings, when: "now" }).split("\n\n").slice(1).join("\n\n")}`,
		].join("\n\n---\n\n");
		const steps: CallUsage[] = [];
		let submitted: TeacherCorrection;
		try {
			submitted = await correct({
				prompt, engine: resolved.engine, modelId: resolved.modelId, chatId, foreground: !background,
				validate: (proposed) => {
					const current = deps.chatStore.getChat(chatId);
					if (!current) return "The session is gone.";
					const applied = applyCorrectionEdits(current.messages, proposed);
					return applied.ok ? null : applied.problem;
				},
				onUsage: (usage) => steps.push(...usage),
			});
		} catch (error) {
			console.error(`[chat ${chatId}] side correction failed:`, error);
			failed(error instanceof Error ? error.message : String(error));
			return;
		} finally {
			if (steps.length > 0 && resolved.usageAdmitted()) {
				try {
					deps.chatStore.appendTurnUsage(chatId, { id: `acu_${randomUUID()}`, kind: "assistant-correction", messageId: anchor, at: now(), model: resolved.modelId, steps });
					emit("record-changed", { chatId });
				} catch { /* the session was deleted */ }
			}
		}
		const { edits, reason } = submitted;
		if (edits.length === 0) {
			// The teacher checked and found nothing wrong: not a failure.
			const check = deps.chatStore.getChat(chatId)?.assistantChecks?.find((entry) => entry.id === checkId);
			const redo = check && redosOf(check).find((entry) => entry.id === redoId);
			if (redo) saveRedo(chatId, checkId, { ...redo, correction: { state: "unchanged", ...(reason ? { reason } : {}) } });
			return;
		}
		// From here to the save nothing awaits, so no turn can start in between.
		const fresh = deps.chatStore.getChat(chatId);
		const check = fresh?.assistantChecks?.find((entry) => entry.id === checkId);
		const redo = check && redosOf(check).find((entry) => entry.id === redoId);
		if (!fresh || !check || !redo) return;
		if (deps.isTurnRunning(chatId) || !hasUnresolvedQuestion(fresh.messages)) {
			// The question was answered meanwhile: the teacher is taking a turn
			// (or will), so the redo goes as a note after all.
			const note: AssistantRedo = { ...redo, via: "now", correction: undefined, steerId: assistantSteerId(checkId, redoId), content: assistantRedoNoteText({ kind: fresh.kind, findings, when: "now" }) };
			if (saveRedo(chatId, checkId, note)) sendNote(chatId, checkId, note, check.failureKeys);
			return;
		}
		const applied = applyCorrectionEdits(fresh.messages, edits);
		if (!applied.ok) { failed(applied.problem); return; }
		deps.chatStore.saveMessages(chatId, applied.messages);
		emit("record-changed", { chatId });
		saveRedo(chatId, checkId, {
			...redo,
			steerId: assistantSteerId(checkId, redoId),
			content: assistantCorrectionNoteText(applied.edits, !!applied.optionsChanged, learner),
			correction: { state: "done", edits: applied.edits, ...(applied.optionsChanged ? { optionsChanged: applied.optionsChanged } : {}), ...(reason ? { reason } : {}) },
		});
	}

	/** One review per session: run the request now (after `graceMs`), or merge
	 *  it into the one waiting behind the review in flight. */
	function schedule(chatId: string, request: CheckRequest, graceMs = 0): Promise<void> {
		const state = stateOf(chatId);
		state.pending = state.pending
			? { turnIds: [...state.pending.turnIds, ...request.turnIds] }
			: request;
		if (state.run) return state.run.done;
		const controller = new AbortController();
		const done = (async () => {
			await pause(graceMs, controller.signal);
			while (state.pending && !controller.signal.aborted) {
				const next = state.pending;
				state.pending = undefined;
				try { await review(chatId, next, controller.signal); }
				catch (error) { if (!isAbort(error)) console.error(`[chat ${chatId}] teaching assistant check failed:`, error); }
			}
		})().finally(() => { if (state.run?.controller === controller) state.run = undefined; });
		state.run = { controller, done };
		return done;
	}

	return {
		turnSettled(chatId, turnIds, graceMs = 0) {
			// Failures reported while the turn ran: fixed now, not after the review
			// (on the next tick, off the settle path).
			const fixing = stateOf(chatId).failures.size === 0
				? Promise.resolve()
				: new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => fixFailures(chatId, turnIds)).catch((error) => console.error(`[chat ${chatId}] render failure fix failed:`, error));
			const reviewing = schedule(chatId, { turnIds: [...turnIds] }, graceMs);
			return Promise.all([fixing, reviewing]).then(() => undefined);
		},
		renderFailures(chatId, failures) {
			const state = stateOf(chatId);
			for (const failure of failures) state.failures.set(`${failure.messageId ?? ""}|${renderFailureKey(failure)}`, failure);
			return fixFailures(chatId, []).catch((error) => console.error(`[chat ${chatId}] render failure fix failed:`, error));
		},
		restoreRepairs(chatId, learnerTurn) {
			const record = deps.chatStore.getChat(chatId);
			if (!record) return;
			for (const check of record.assistantChecks ?? []) {
				for (const redo of redosOf(check)) {
					if (!redoOwed(redo, record.messages)) continue;
					if (redo.via === "now" || (learnerTurn && ridesNextTurn(redo))) sendNote(chatId, check.id, redo, check.failureKeys);
				}
			}
		},
		list(chatId) {
			const record = deps.chatStore.getChat(chatId);
			if (!record) return null;
			return (record.assistantChecks ?? []).flatMap((check) => {
				const view = assistantCheckView(check, record.messages);
				return view ? [view] : [];
			});
		},
		dismiss(chatId, checkId, finding) {
			const record = deps.chatStore.getChat(chatId);
			const check = record?.assistantChecks?.find((entry) => entry.id === checkId);
			if (!record || !check || !check.findings[finding]) return "not_found";
			const redo = redosOf(check).filter((entry) => entry.findings.includes(finding)).at(-1);
			if (redo && ((redo.via === "now" && !redoDelivered(redo, record.messages)) || redo.correction?.state === "running")) return "busy";
			// A note still waiting for the next turn is withdrawn with its finding.
			const withdrawn = redo?.via === "next-turn" && !redoDelivered(redo, record.messages) ? redo.id : undefined;
			deps.chatStore.updateAssistantChecks(chatId, (checks) => checks.map((entry) => entry.id !== checkId ? entry : {
				...entry,
				...(withdrawn ? { redos: redosOf(entry).filter((item) => item.id !== withdrawn) } : {}),
				findings: entry.findings.map((item, index) => index === finding && !item.dismissedAt ? { ...item, dismissedAt: now() } : item),
			}));
			emit("assistant-checks-changed", { chatId });
			return "ok";
		},
		async comment(chatId, input) {
			const record = deps.chatStore.getChat(chatId);
			if (!record || record.kind === "intake" || !record.messages.some((message) => message.id === input.messageId && message.role === "assistant")) return "not_found";
			const id = newId();
			const finding: AssistantFinding = { category: "comment", severity: "warning", summary: input.comment, detail: input.figure.location, figure: { ...input.figure } };
			const check: AssistantCheck = { id, messageId: input.messageId, at: now(), findings: [finding], origin: "learner" };
			if (deps.chatStore.updateAssistantChecks(chatId, (checks) => [...checks, check]) === null) return "not_found";
			emit("assistant-checks-changed", { chatId });
			return startRedo(chatId, id, [0], "now", false);
		},
		async redo(chatId, checkId, finding, when) {
			const record = deps.chatStore.getChat(chatId);
			const check = record?.assistantChecks?.find((entry) => entry.id === checkId);
			if (!record || !check || !check.findings[finding] || check.findings[finding]!.dismissedAt) return "not_found";
			const redo = redosOf(check).filter((entry) => entry.findings.includes(finding)).at(-1);
			if (redo && ((redo.via === "now" && !redoDelivered(redo, record.messages)) || redo.correction?.state === "running")) return "busy";
			if (redo?.via === "next-turn" && !redoDelivered(redo, record.messages)) {
				// Already waiting for the next turn: "now" replaces it, "next turn" again is a no-op.
				if (when === "next-turn") return "ok";
				deps.chatStore.updateAssistantChecks(chatId, (checks) => checks.map((entry) => entry.id !== checkId ? entry : { ...entry, redos: redosOf(entry).filter((item) => item.id !== redo.id) }));
			}
			return startRedo(chatId, checkId, [finding], when, false);
		},
	};
}
