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
 *
 * Thin wrapper over the server barrel (the import law).
 */
import { dismissAssistantFinding, listAssistantChecks, redoAssistantFinding } from "@/src/server";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await ctx.params;
	const checks = listAssistantChecks(id);
	if (!checks) return Response.json({ error: "Unknown chat" }, { status: 404 });
	return Response.json({ checks });
}

const OPS = ["dismiss", "redo-now", "redo-next-turn"] as const;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await ctx.params;
	const body = (await request.json().catch(() => null)) as { op?: unknown; id?: unknown; finding?: unknown } | null;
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
