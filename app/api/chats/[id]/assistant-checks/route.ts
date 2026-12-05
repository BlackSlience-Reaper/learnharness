/**
 * The teaching assistant's cards for one session.
 *
 * GET  → 200 { checks }  (each check's findings that are not dismissed,
 *        most severe first, each with its status)
 *      → 404 unknown chat
 * POST { op: "dismiss", id, finding }        → 200 { ok: true }
 *      → 409 { code: "busy" } while that finding's redo is on its way
 * POST { op: "redo-now" | "redo-next-turn", id, finding }
 *      → 200 { ok: true }
 *      → 200 { send: true } when the connection allows no automatic turn
 *        and no run can carry a hidden note: the client sends the finding
 *        as the learner's own message
 *      → 409 { code: "busy" } while a redo of it is already on its way
 *      → 400 bad body, 404 unknown chat, check or finding
 * POST { op: "comment", messageId, comment, figure: { language, source, location } }
 *      the learner's comment on a figure in that message, with Fix: a check
 *      of its own, redone at once
 *      → 200 { ok: true } or { send: true } (as for redo)
 *      → 400 bad body, 404 unknown chat or message
 *
 * Thin wrapper over the server barrel (the import law).
 */
import { commentOnFigure, dismissAssistantFinding, listAssistantChecks, redoAssistantFinding } from "@/src/server";
import { RENDER_FAILURE_MAX_SOURCE_CHARS } from "@/src/core";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await ctx.params;
	const checks = listAssistantChecks(id);
	if (!checks) return Response.json({ error: "Unknown chat" }, { status: 404 });
	return Response.json({ checks });
}

const OPS = ["dismiss", "redo-now", "redo-next-turn"] as const;
const COMMENT_MAX_CHARS = 4000;
const LOCATION_MAX_CHARS = 1000;

const text = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;

async function postComment(chatId: string, body: Record<string, unknown>): Promise<Response> {
	const figure = body.figure as Record<string, unknown> | null | undefined;
	if (!text(body.messageId, 200) || !text(body.comment, COMMENT_MAX_CHARS) || !figure || typeof figure !== "object"
		|| !text(figure.language, 40) || !text(figure.source, RENDER_FAILURE_MAX_SOURCE_CHARS) || !text(figure.location, LOCATION_MAX_CHARS)) {
		return Response.json({ error: "body must be { op: \"comment\", messageId: string, comment: string, figure: { language: string, source: string, location: string } }" }, { status: 400 });
	}
	const outcome = await commentOnFigure(chatId, {
		messageId: body.messageId, comment: body.comment.trim(),
		figure: { language: figure.language, source: figure.source, location: figure.location },
	});
	if (outcome === "not_found") return Response.json({ error: "Unknown chat or message" }, { status: 404 });
	if (outcome === "send") return Response.json({ send: true });
	return Response.json({ ok: true });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await ctx.params;
	const body = (await request.json().catch(() => null)) as { op?: unknown; id?: unknown; finding?: unknown } | null;
	if (body && body.op === "comment") return postComment(id, body as Record<string, unknown>);
	if (!body || !(OPS as readonly unknown[]).includes(body.op) || typeof body.id !== "string" || !body.id || typeof body.finding !== "number" || !Number.isInteger(body.finding) || body.finding < 0) {
		return Response.json({ error: "body must be { op: \"dismiss\" | \"redo-now\" | \"redo-next-turn\", id: string, finding: number }" }, { status: 400 });
	}
	const outcome = body.op === "dismiss"
		? dismissAssistantFinding(id, body.id, body.finding)
		: await redoAssistantFinding(id, body.id, body.finding, body.op === "redo-now" ? "now" : "next-turn");
	if (outcome === "not_found") return Response.json({ error: "Unknown chat, check or finding" }, { status: 404 });
	if (outcome === "busy") return Response.json({ error: "This finding is already being redone.", code: "busy" }, { status: 409 });
	if (outcome === "send") return Response.json({ send: true });
	return Response.json({ ok: true });
}
