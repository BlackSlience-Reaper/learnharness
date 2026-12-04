// POST /api/chats/[id]/steer/withdraw — take a queued composer steer back
// (the queue line's Edit and Send now, 2026-12-05).
//
// Body: { id, holdRest? }. `id` is the steer's client-minted id. 200 means
// the message left the queue and no run will deliver it: the client owns
// its words again. 409 means there was nothing to take back — the live run
// already drained it (its card is landing) or it was never queued — and
// the client leaves the line alone.
//
// `holdRest` is Send now's half: the chat's other queued steers stay queued
// behind the message being sent ahead of them (withdrawUserSteer).
import { getChat, withdrawUserSteer } from "@/src/server";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await ctx.params;
	if (!getChat(id)) return Response.json({ error: "unknown chat" }, { status: 404 });
	let body: { id?: unknown; holdRest?: unknown } | null;
	try {
		body = (await request.json()) as { id?: unknown; holdRest?: unknown } | null;
	} catch {
		return Response.json({ error: "body must be JSON" }, { status: 400 });
	}
	if (typeof body !== "object" || body === null || typeof body.id !== "string" || body.id.length === 0) {
		return Response.json({ error: "withdraw requires the steer's id" }, { status: 400 });
	}
	if (body.holdRest !== undefined && typeof body.holdRest !== "boolean") {
		return Response.json({ error: "holdRest must be a boolean" }, { status: 400 });
	}
	if (!withdrawUserSteer(id, body.id, body.holdRest === true)) {
		return Response.json({ error: "this message is no longer queued" }, { status: 409 });
	}
	return Response.json({ ok: true });
}
