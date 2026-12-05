/**
 * The teaching assistant's routes and production seam:
 * POST /api/chats/:id/render-failures (body validation, unknown session),
 * GET/POST /api/chats/:id/assistant-checks (list, dismiss, redo), which turns
 * are due a check, and the role's engine (the cheap slot, or its own
 * override). Isolated LH_DATA_DIR.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-assistant-route-"));
process.env.LH_DATA_DIR = TMP_DATA;
process.env.LH_AUTH_FILE = path.join(TMP_DATA, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}\n");
after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const failures = await import("../app/api/chats/[id]/render-failures/route.ts");
const checks = await import("../app/api/chats/[id]/assistant-checks/route.ts");
const { stores } = await import("../src/server/stores.ts");
const { writeSettings } = await import("../src/store/settings.ts");
const { resolveRoleEngine } = await import("../src/server/role-engine.ts");
const { assistantCheckDue } = await import("../src/server/assistant-check.ts");
const { ROLE_SLOT } = await import("../src/core/settings.ts");
const { resolveRoleSpec } = await import("../src/core/settings-resolution.ts");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const postFailures = (id: string, body: unknown) => failures.POST(new Request(`http://localhost/api/chats/${id}/render-failures`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(id));
const postCheck = (id: string, body: unknown) => checks.POST(new Request(`http://localhost/api/chats/${id}/assistant-checks`, { method: "POST", body: JSON.stringify(body) }), ctx(id));
const getChecks = (id: string) => checks.GET(new Request(`http://localhost/api/chats/${id}/assistant-checks`), ctx(id));
const one = { kind: "code-block", language: "tikz", source: "\\draw (0,0);", error: "TeX compilation failed." };

function session() {
	const chat = stores.chatStore.createChat("hello");
	stores.chatStore.saveMessages(chat.id, [
		{ id: "u1", role: "user", content: "hello", timestamp: 1 } as never,
		{ id: "a1", role: "assistant", content: [{ type: "text", text: "no figure here" }], api: "faux", provider: "faux", model: "faux",
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, stopReason: "stop", timestamp: 2 } as never,
	]);
	return chat.id;
}

describe("POST /api/chats/:id/render-failures", () => {
	it("refuses a body that is not 1-20 well-formed failures", async () => {
		const chatId = session();
		for (const body of ["not json", {}, { failures: [] }, { failures: [{ ...one, kind: "video" }] }, { failures: [{ ...one, source: "" }] }, { failures: Array.from({ length: 21 }, () => one) }]) {
			const res = await postFailures(chatId, body);
			assert.equal(res.status, 400, JSON.stringify(body).slice(0, 40));
		}
	});

	it("404s for an unknown session and accepts a report for a known one", async () => {
		assert.equal((await postFailures("chat_missing", { failures: [one] })).status, 404);
		const chatId = session();
		const res = await postFailures(chatId, { failures: [one] }); // not in the teacher's output: accepted, then ignored
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { ok: true });
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(stores.chatStore.getChat(chatId)!.assistantChecks, undefined);
	});
});

describe("/api/chats/:id/assistant-checks", () => {
	it("lists each card's findings with their severity and status, never the note's text, and hides dismissed ones", async () => {
		assert.equal((await getChecks("chat_missing")).status, 404);
		const chatId = session();
		assert.deepEqual(await (await getChecks(chatId)).json(), { checks: [] });
		const finding = { category: "content" as const, summary: "符号错了。", detail: "应为负号。" };
		const display = { category: "render" as const, severity: "error" as const, summary: "图没有显示。", detail: "加花括号。" };
		stores.chatStore.updateAssistantChecks(chatId, () => [
			{ id: "ac_1", messageId: "a1", at: "2026-12-04T10:00:00.000Z", findings: [finding] },
			{ id: "ac_2", messageId: "a1", at: "2026-12-04T10:01:00.000Z", findings: [display], failureKeys: ["k"],
				redos: [{ id: "r_1", findings: [0], at: "2026-12-04T10:01:00.000Z", via: "now", steerId: "steer_ac_2_r_1", content: "SECRET NOTE TEXT" }] },
		]);
		const listed = await (await getChecks(chatId)).json();
		assert.deepEqual(listed, { checks: [
			{ id: "ac_1", messageId: "a1", at: "2026-12-04T10:00:00.000Z", findings: [{ index: 0, ...finding, severity: "warning", status: "open" }] },
			{ id: "ac_2", messageId: "a1", at: "2026-12-04T10:01:00.000Z", findings: [{ index: 0, ...display, status: "fixing" }] },
		] });
		assert.equal(JSON.stringify(listed).includes("SECRET NOTE TEXT"), false);

		const later = await postCheck(chatId, { op: "redo-next-turn", id: "ac_1", finding: 0 });
		assert.equal(later.status, 200);
		assert.deepEqual(await later.json(), { ok: true });
		assert.equal((await (await getChecks(chatId)).json()).checks[0].findings[0].status, "next-turn");
		assert.equal((await postCheck(chatId, { op: "dismiss", id: "ac_1", finding: 0 })).status, 200);
		const busy = await postCheck(chatId, { op: "dismiss", id: "ac_2", finding: 0 });
		assert.equal(busy.status, 409);
		assert.equal((await busy.json()).code, "busy");
		assert.deepEqual((await (await getChecks(chatId)).json()).checks.map((check: { id: string }) => check.id), ["ac_2"]);
	});

	it("refuses a malformed operation, and an unknown check or finding", async () => {
		const chatId = session();
		stores.chatStore.updateAssistantChecks(chatId, () => [{ id: "ac_1", messageId: "a1", at: "2026-12-04T10:00:00.000Z", findings: [{ category: "content", summary: "s", detail: "d" }] }]);
		for (const body of [
			null, {}, { op: "delete", id: "ac_1", finding: 0 }, { op: "sent", id: "ac_1", finding: 0 }, { op: "dismiss", finding: 0 }, { op: "dismiss", id: "", finding: 0 },
			{ op: "dismiss", id: "ac_1" }, { op: "dismiss", id: "ac_1", finding: -1 }, { op: "redo-now", id: "ac_1", finding: 0.5 }, { op: "redo-now", id: "ac_1", finding: "0" },
		]) assert.equal((await postCheck(chatId, body)).status, 400, JSON.stringify(body));
		assert.equal((await postCheck(chatId, { op: "dismiss", id: "ac_none", finding: 0 })).status, 404);
		assert.equal((await postCheck(chatId, { op: "dismiss", id: "ac_1", finding: 1 })).status, 404);
		assert.equal((await postCheck("chat_missing", { op: "dismiss", id: "ac_1", finding: 0 })).status, 404);
	});
});

describe("which turns are checked, and on which model", () => {
	it("teaching and practice turns that reached a model and were not interrupted; never an intake", () => {
		assert.equal(assistantCheckDue({ dispatched: true, aborted: false, kind: undefined }), true);
		assert.equal(assistantCheckDue({ dispatched: true, aborted: false, kind: "teach" }), true);
		assert.equal(assistantCheckDue({ dispatched: true, aborted: false, kind: "practice" }), true);
		assert.equal(assistantCheckDue({ dispatched: true, aborted: false, kind: "intake" }), false);
		assert.equal(assistantCheckDue({ dispatched: false, aborted: false, kind: "teach" }), false);
		assert.equal(assistantCheckDue({ dispatched: true, aborted: true, kind: "teach" }), false);
	});

	it("the assistant runs on the cheap slot, refuses honestly when it is empty, and takes its own override", async () => {
		assert.equal(ROLE_SLOT.teachingAssistant, "cheap");
		const refused = await resolveRoleEngine("teachingAssistant", { purpose: "background" });
		assert.equal(refused.ok, false);
		if (!refused.ok) assert.deepEqual((refused.body as { missing?: string[] }).missing, ["cheap"]);
		const cheap = { provider: "openrouter", id: "qwen/qwen3.8-flash" }, own = { provider: "openrouter", id: "google/gemini-3-flash" };
		writeSettings({ version: 1, models: { cheap: { model: cheap, thinkingLevel: "low" } } });
		assert.deepEqual(resolveRoleSpec("teachingAssistant", stores.settingsStore.readSettings()), { ...cheap, thinkingLevel: "low" });
		writeSettings({ version: 1, models: { cheap: { model: cheap, thinkingLevel: "low" } }, agent: { models: { teachingAssistant: { model: own, thinkingLevel: "high" } } } });
		assert.deepEqual(resolveRoleSpec("teachingAssistant", stores.settingsStore.readSettings()), { ...own, thinkingLevel: "high" });
	});
});
