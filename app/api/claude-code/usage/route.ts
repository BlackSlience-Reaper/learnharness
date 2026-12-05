import { claudeCodeUsageResponse } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The latest Claude plan usage reading saved from Claude Code turns. */
export async function GET(request: Request) {
	return claudeCodeUsageResponse(request);
}
