/**
 * The teaching assistant, server side: the trigger after a settled turn, the
 * render-failure intake, and the production wiring of the checker
 * (agent/subagents/assistant-checker.ts) to the role engine, turn liveness
 * and the wake pipeline.
 */

import { ASSISTANT_CHECK_GRACE_MS, abortAssistantCheck, createAssistantChecker, type LearnerFigureComment } from "../agent/subagents/assistant-checker.ts";
import type { AssistantCheckView, RenderFailure } from "../core/assistant-check.ts";
import type { ChatKind } from "../core/contracts/chat.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { automaticFollowUpAllowed, deliverJobResult } from "./jobs.ts";
import { connectionBackgroundAllowed, resolveRoleEngine, type RoleEngineResult } from "./role-engine.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { isTurnRunning } from "./turn-liveness.ts";
import { resolveConversationSpec } from "../core/settings-resolution.ts";
import { modelsNotConfigured, providerKeyMissing } from "../core/settings.ts";
import { piEngineForSpec } from "../agent/models.ts";
import { isSubscriptionProvider } from "../agent/subscription-connections.ts";
import { providerKeyPresent } from "./keys.ts";
import { refreshConnectionCatalog } from "./model-catalog.ts";

/** The conversation's own model and thinking level, for a side correction:
 *  the teacher corrects its own words. `background`: an automatic redo. */
async function conversationEngine(chatId: string, background: boolean): Promise<RoleEngineResult> {
	const spec = resolveConversationSpec(stores.chatStore.getChat(chatId)?.settings, effectiveSettings().models.strong);
	if (!spec) return { ok: false, status: 503, body: modelsNotConfigured(["strong"]) };
	if (isSubscriptionProvider(spec.provider)) await refreshConnectionCatalog(spec.provider);
	if (!providerKeyPresent(spec.provider)) return { ok: false, status: 503, body: providerKeyMissing(spec.provider, ["strong"]) };
	if (background && !connectionBackgroundAllowed(spec.provider)) {
		return { ok: false, status: 503, body: { error: "Background use is not allowed for this connection.", code: "background_use_off" } };
	}
	try {
		let denied = false;
		const engine = piEngineForSpec(spec, background, { captured() {}, beforeDispatch() {}, noDispatch() { denied = true; } },
			() => stores.settingsStore.readSettings()?.models?.strong?.cacheRetention);
		return { ok: true, engine, modelId: `${engine.model.provider}:${engine.model.id}`, usageAdmitted: () => !denied };
	} catch {
		return { ok: false, status: 503, body: { error: "The selected model is unavailable.", code: "model_unavailable" } };
	}
}

const checker = createAssistantChecker({
	chatStore: stores.chatStore,
	// The slot's (or the override's) own thinking level: a check reads and judges.
	engineFor: () => resolveRoleEngine("teachingAssistant", { purpose: "background" }),
	correctionEngineFor: conversationEngine,
	isTurnRunning,
	automaticAllowed: (chatId) => automaticFollowUpAllowed(chatId),
	deliver: (steer) => deliverJobResult(steer),
});

/** Teaching and practice turns that reached a model and were not interrupted
 *  are checked; an intake interview is not. */
export function assistantCheckDue(turn: { dispatched: boolean; aborted: boolean; kind: ChatKind | undefined }): boolean {
	return turn.dispatched && !turn.aborted && turn.kind !== "intake";
}

/** The check after a turn settles. Fire-and-forget: never blocks or fails
 *  the turn. Skipped under tests (scripted chats are fixtures; the checker
 *  is tested directly with scripted runs). `messages` are the turn's own. */
// The checker's first step is a timer, so nothing here runs on the settle path.
export function triggerAssistantCheck(chatId: string, turn: { dispatched: boolean; aborted: boolean; kind: ChatKind | undefined; messages: readonly LhMessage[] }): void {
	if (process.env.NODE_ENV === "test" || !assistantCheckDue(turn)) return;
	const turnIds = turn.messages.map((message) => message.id);
	// Off the settle path (the record read can be large). Render failures do
	// not wait for the review: the checker fixes them as soon as it can.
	void checker.turnSettled(chatId, turnIds, ASSISTANT_CHECK_GRACE_MS);
}

/** POST /api/chats/:id/render-failures: the learner's app could not render
 *  these. False when the session is unknown. */
export function noteRenderFailures(chatId: string, failures: readonly RenderFailure[]): boolean {
	const record = stores.chatStore.getChat(chatId);
	if (!record) return false;
	if (record.kind !== "intake") void checker.renderFailures(chatId, failures);
	return true;
}

/** Before a turn's agent registers: any note that never reached the
 *  transcript joins the wake pipeline's queue again and rides this run, and
 *  when the learner started it, so do the notes waiting for his next turn. */
export function restoreAssistantRepairs(chatId: string, learnerTurn: boolean): void {
	try { checker.restoreRepairs(chatId, learnerTurn); }
	catch (error) { console.error(`[chat ${chatId}] teaching assistant note restore failed:`, error); }
}

export function listAssistantChecks(chatId: string): AssistantCheckView[] | null {
	return checker.list(chatId);
}

export function dismissAssistantFinding(chatId: string, checkId: string, finding: number): "ok" | "busy" | "not_found" {
	return checker.dismiss(chatId, checkId, finding);
}

/** The learner's Redo now / Redo next turn on one finding. */
export function redoAssistantFinding(chatId: string, checkId: string, finding: number, when: "now" | "next-turn"): Promise<"ok" | "send" | "busy" | "not_found"> {
	return checker.redo(chatId, checkId, finding, when);
}

/** The learner's comment on a figure, with Fix: redone at once. */
export function commentOnFigure(chatId: string, input: LearnerFigureComment): Promise<"ok" | "send" | "not_found"> {
	return checker.comment(chatId, input);
}

export { abortAssistantCheck };
