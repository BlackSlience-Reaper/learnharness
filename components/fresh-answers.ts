/**
 * The answers the learner has just sent, so a graded card plays its
 * marking animation once, right after submission (owner, 2026-12-05), and
 * never when it reappears later: a session switch, a reload, scrolling
 * back to an old question.
 *
 * A short window rather than a one-shot flag: the optimistic card and the
 * saved one may mount in turn, and both should draw. Once the animation is
 * over, the answer is retired and the card shows its marks at rest.
 */

const FRESH_WINDOW_MS = 4000;
const sent = new Map<string, number>();

/** The learner just submitted this question's answer. */
export function markAnswerFresh(toolCallId: string): void {
	sent.set(toolCallId, Date.now());
}

/** Whether this answer was sent moments ago and should animate. */
export function isAnswerFresh(toolCallId: string | undefined): boolean {
	if (!toolCallId) return false;
	const at = sent.get(toolCallId);
	if (at === undefined) return false;
	if (Date.now() - at < FRESH_WINDOW_MS) return true;
	sent.delete(toolCallId);
	return false;
}

/** The card finished its animation: later mounts show it at rest. */
export function retireFreshAnswer(toolCallId: string | undefined): void {
	if (toolCallId) sent.delete(toolCallId);
}
