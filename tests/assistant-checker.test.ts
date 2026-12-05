/**
 * The teaching assistant's check, service half
 * (src/agent/subagents/assistant-checker.ts): WHEN a check runs (which turns,
 * a render failure reported during or after a turn and fixed without waiting
 * for the review, one review per session)
 * and WHAT HAPPENS to its findings (by severity: errors redone at once,
 * warnings and tips redone or dismissed from the learner's card; a side
 * correction while a question is open; cost). The model calls are scripted;
 * the store is the real one over an isolated LH_DATA_DIR; the wake pipeline
 * is a spy.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-assistant-checker-"));
process.env.LH_DATA_DIR = TMP_DATA;
process.env.LH_AUTH_FILE = path.join(TMP_DATA, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}\n");

import type { PiEngine } from "../src/agent/models.ts";
import type { TeachingAssistantRun } from "../src/agent/subagents/teaching-assistant.ts";
import type { TeacherCorrection, TeacherCorrectionRun } from "../src/agent/subagents/teacher-correction.ts";
import type { AssistantFinding } from "../src/core/contracts/chat.ts";
import type { LhMarkerMessage, LhMessage } from "../src/core/native-messages.ts";
import type { RenderFailure } from "../src/core/assistant-check.ts";
const { chatStore } = await import("../src/store/chats.ts");
const { subscribe } = await import("../src/core/events.ts");
const { abortAssistantCheck, createAssistantChecker } = await import("../src/agent/subagents/assistant-checker.ts");
const { ASSISTANT_NOTE_INTRO, ASSISTANT_NOTE_NEXT_TURN_INTRO, LEARNER_COMMENT_CORRECTION_HEADER, LEARNER_COMMENT_NOTE_INTRO, assistantSendText, assistantSteerId, renderFailureKey } = await import("../src/core/assistant-check.ts");

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

let seq = 0;
const learner = (text: string): LhMessage => ({ id: `u${seq++}`, role: "user", content: text, timestamp: 1 } as never);
const assistant = (content: unknown[], extra: Record<string, unknown> = {}): LhMessage => ({
	id: `a${seq++}`, role: "assistant", content,
	api: "faux", provider: "faux", model: "faux", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, stopReason: "stop", timestamp: 1, ...extra,
} as never);
const prose = (text: string) => assistant([{ type: "text", text }]);

const TIKZ = "\\begin{document}\n\\draw (0,0) to[V, l=$u_O=\\pm U_Z$] (0,3);\n\\end{document}";
const failure: RenderFailure = { kind: "code-block", language: "tikz", source: TIKZ, error: "TeX compilation failed: Extra }, or forgotten $." };
const lesson = `看图：\n\n\`\`\`tikz\n${TIKZ}\n\`\`\`\n\n继续。`;
const diagnosis: AssistantFinding = { category: "render", summary: "电路图没有显示。", detail: "给标签加花括号。" };
/** What a reported failure becomes: no model's diagnosis, an error. */
const undiagnosed: AssistantFinding = { category: "render", severity: "error", summary: "The `tikz` block failed to render.", detail: failure.error, failure: { kind: "code-block", language: "tikz", source: TIKZ, error: failure.error } };
const presentation: AssistantFinding = { category: "presentation", summary: "“见上图”没有图。", detail: "补上图。" };
const content: AssistantFinding = { category: "content", summary: "公式符号错了。", detail: "应为负号。" };
const step = { model: "faux:faux", inputTokens: 10, outputTokens: 5 } as never;

const deferred = <T = void>() => {
	let resolve!: (value: T) => void, reject!: (error: unknown) => void;
	const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
	return { promise, resolve, reject };
};

/** A checker over the real store, with everything else scripted. */
function harness(opts: {
	findings?: AssistantFinding[] | ((run: TeachingAssistantRun) => Promise<AssistantFinding[]> | AssistantFinding[]);
	engine?: "ok" | "refused" | "unbilled";
	automatic?: boolean;
	/** The side correction's submission. */
	correction?: (run: TeacherCorrectionRun) => Promise<TeacherCorrection> | TeacherCorrection;
} = {}) {
	const state = { running: false, runs: [] as TeachingAssistantRun[], corrections: [] as Array<{ run: TeacherCorrectionRun; background: boolean }>, delivered: [] as LhMarkerMessage[], deliveries: [] as Array<{ promise: Promise<void>; resolve: (value: void) => void; reject: (error: unknown) => void }>, active: 0, peak: 0 };
	let n = 0;
	const checker = createAssistantChecker({
		chatStore,
		engineFor: async () => opts.engine === "refused"
			? { ok: false as const, status: 503 as const, body: { code: "models_not_configured" } }
			: { ok: true as const, engine: {} as PiEngine, modelId: "faux:faux", usageAdmitted: () => opts.engine !== "unbilled" },
		correctionEngineFor: async (_chatId, background) => {
			state.corrections.push({ run: undefined as never, background });
			return { ok: true as const, engine: {} as PiEngine, modelId: "faux:teacher", usageAdmitted: () => true };
		},
		correct: async (run) => {
			state.corrections.at(-1)!.run = run;
			return opts.correction ? await opts.correction(run) : { edits: [], reason: "nothing to change" };
		},
		isTurnRunning: () => state.running,
		automaticAllowed: () => opts.automatic ?? true,
		deliver: (steer) => { state.delivered.push(steer); const d = deferred(); state.deliveries.push(d); return d.promise; },
		run: async (run) => {
			state.runs.push(run);
			state.peak = Math.max(state.peak, ++state.active);
			try {
				run.onUsage?.([step]);
				const findings = opts.findings ?? [];
				return typeof findings === "function" ? await findings(run) : findings;
			} finally { state.active--; }
		},
		now: () => "2026-12-04T10:00:00.000Z",
		newId: () => `ac_test_${n++}`,
	});
	return { checker, state };
}

const chats: string[] = [];
function session(messages: LhMessage[], kind?: "practice" | "intake") {
	const chat = chatStore.createChat("Test: assistant check", kind);
	chats.push(chat.id);
	chatStore.saveMessages(chat.id, messages);
	return chat.id;
}
const record = (chatId: string) => chatStore.getChat(chatId)!;
const idsOf = (messages: LhMessage[]) => messages.map((message) => message.id);

afterEach(() => { for (const id of chats.splice(0)) { abortAssistantCheck(id); chatStore.deleteChat(id); } });

describe("when a check runs", () => {
	it("a settled teaching turn with something to show is checked once, on what it sent", async () => {
		const turn = [prose("这是迟滞比较器的原理。")];
		const chatId = session([learner("讲迟滞比较器"), ...turn]);
		const { checker, state } = harness();
		await checker.turnSettled(chatId, idsOf(turn));
		assert.equal(state.runs.length, 1);
		assert.ok(state.runs[0]!.prompt.includes("Session kind: teaching session"));
		assert.ok(state.runs[0]!.prompt.includes("[TEACHER] 这是迟滞比较器的原理。"));
		assert.ok(state.runs[0]!.prompt.includes("Earlier conversation (context only):\n\n[LEARNER] 讲迟滞比较器"));
		assert.equal(record(chatId).assistantChecks, undefined, "nothing found: nothing saved");
		assert.equal(state.delivered.length, 0);
	});

	it("a practice turn is checked; an intake interview is not", async () => {
		const practiceTurn = [prose("题目：求 T。")];
		const practice = session(practiceTurn, "practice");
		const intakeTurn = [prose("你学过模电吗？")];
		const intake = session(intakeTurn, "intake");
		const { checker, state } = harness();
		await checker.turnSettled(practice, idsOf(practiceTurn));
		await checker.turnSettled(intake, idsOf(intakeTurn));
		await checker.renderFailures(intake, [failure]);
		assert.equal(state.runs.length, 1);
		assert.ok(state.runs[0]!.prompt.includes("Session kind: practice session"));
	});

	it("a turn that showed the learner nothing, or ended in an error or an abort, is not checked", async () => {
		const silent = [assistant([{ type: "thinking", thinking: "plan" }, { type: "toolCall", id: "p1", name: "plan_init", arguments: {} }])];
		const failed = [prose("开始讲"), assistant([{ type: "text", text: "半句" }], { stopReason: "error" })];
		const aborted = [assistant([{ type: "text", text: "被打断" }], { stopReason: "aborted" })];
		const { checker, state } = harness();
		for (const turn of [silent, failed, aborted]) await checker.turnSettled(session([learner("go"), ...turn]), idsOf(turn));
		assert.equal(state.runs.length, 0);
	});

	it("a failure reported while the turn is still running waits for it to settle, then is fixed apart from the review", async () => {
		const chatId = session([learner("画电路")]);
		const { checker, state } = harness({ findings: [diagnosis] });
		state.running = true;
		await checker.renderFailures(chatId, [failure]); // the block finished mid-stream
		assert.equal(state.delivered.length, 0, "the block is not in the record yet");
		const turn = [prose(lesson)];
		chatStore.saveMessages(chatId, [...record(chatId).messages, ...turn]);
		state.running = false;
		await checker.turnSettled(chatId, idsOf(turn));
		assert.equal(state.delivered.length, 1, "the redo went out");
		assert.equal(state.runs.length, 1, "the turn is still reviewed");
		assert.equal(state.runs[0]!.prompt.includes("failed to render"), false, "the review is not told of the failure");
		const checks = record(chatId).assistantChecks!;
		assert.equal(checks.length, 1, "the review's own render finding is dropped");
		assert.deepEqual(checks[0]!.findings, [undiagnosed]);
	});

	it("a block still rendering when the turn settled: its failure is fixed when reported, not after the review", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ findings: [] });
		const settled = checker.turnSettled(chatId, idsOf(turn), 60);
		await new Promise((resolve) => setTimeout(resolve, 10));
		await checker.renderFailures(chatId, [failure]);
		assert.equal(state.delivered.length, 1, "fixed at once");
		assert.equal(state.runs.length, 0, "the review has not started yet");
		await settled;
		assert.equal(state.runs.length, 1);
		assert.equal(state.runs[0]!.prompt.includes("failed to render"), false);
	});

	it("a failure reported while a review is running does not wait for it", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const gate = deferred<AssistantFinding[]>();
		const { checker, state } = harness({ findings: () => gate.promise });
		const reviewing = checker.turnSettled(chatId, idsOf(turn));
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(state.runs.length, 1, "the review is under way");
		await checker.renderFailures(chatId, [failure]);
		assert.equal(state.delivered.length, 1, "the redo did not wait for the review");
		gate.resolve([diagnosis, content]);
		await reviewing;
		assert.equal(state.runs.length, 1, "no second model call for the failure");
		assert.deepEqual(record(chatId).assistantChecks!.map((check) => check.findings.map((finding) => finding.category)), [["render"], ["content"]]);
	});

	it("a failure reported after the turn settled is fixed at once, with no model call", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ findings: [diagnosis, content] });
		await checker.renderFailures(chatId, [failure]);
		assert.equal(state.runs.length, 0);
		const [check] = record(chatId).assistantChecks!;
		assert.deepEqual(check!.findings, [undiagnosed]);
		assert.equal(check!.messageId, turn[0]!.id, "the card sits under the message that holds the block");
		assert.equal(state.delivered.length, 1);
	});

	it("a failure that is not in what the teacher said since the learner spoke is ignored", async () => {
		const old = [prose(lesson)];
		const chatId = session([learner("画电路"), ...old, learner("谢谢，下一节"), prose("下一节讲振荡器。")]);
		const { checker, state } = harness({ findings: [diagnosis] });
		await checker.renderFailures(chatId, [failure]); // an old turn's block, rendered on reopening the session
		await checker.renderFailures(chatId, [{ ...failure, source: "\\draw (9,9) -- (1,1);" }]); // a side answer's block
		assert.equal(state.runs.length, 0);
		assert.equal(state.delivered.length, 0);
		assert.equal(record(chatId).assistantChecks, undefined);
	});

	it("the same failure reported again (a reload renders it again) is not handled twice", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ findings: [diagnosis] });
		await checker.renderFailures(chatId, [failure]);
		await checker.renderFailures(chatId, [{ ...failure, source: `${TIKZ}\n`, error: "worded differently" }]);
		assert.equal(state.runs.length, 0, "no model call");
		assert.equal(state.delivered.length, 1);
		assert.deepEqual(record(chatId).assistantChecks![0]!.failureKeys, [`${renderFailureKey(failure)}@${turn[0]!.id}`]);
	});

	it("the same broken source written again in a later message is a new failure, not a repeat", async () => {
		const first = [prose(lesson)];
		const chatId = session([learner("画电路"), ...first]);
		const { checker, state } = harness({ findings: [diagnosis] });
		await checker.renderFailures(chatId, [failure]);
		// The note is delivered and the teacher's redo carries the identical block.
		const redo = [prose(`重画如下：\n\n${lesson}`)];
		chatStore.saveMessages(chatId, [...record(chatId).messages, state.delivered[0]!, ...redo]);
		await checker.renderFailures(chatId, [{ ...failure, messageId: redo[0]!.id }]);
		assert.equal(state.delivered.length, 2, "the second attempt is asked for");
		assert.deepEqual(record(chatId).assistantChecks!.map((check) => check.failureKeys), [[`${renderFailureKey(failure)}@${first[0]!.id}`], [`${renderFailureKey(failure)}@${redo[0]!.id}`]]);
		assert.equal(record(chatId).assistantChecks![1]!.messageId, redo[0]!.id);
		// A third identical redo: errors have no limit, so it is asked for too.
		const again = [prose(`再画一次：\n\n${lesson}`)];
		chatStore.saveMessages(chatId, [...record(chatId).messages, state.delivered[1]!, ...again]);
		await checker.renderFailures(chatId, [failure]); // no message hint: the latest message that shows it
		assert.equal(state.delivered.length, 3);
		assert.equal(record(chatId).assistantChecks![2]!.manual, undefined);
		assert.equal(record(chatId).assistantChecks![2]!.messageId, again[0]!.id);
	});

	it("a report's message id is only a hint: an id the record does not know falls back to the message that shows the block", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ findings: [diagnosis] });
		// The view reported while streaming (a provisional id), then again once it adopted the saved record.
		await checker.renderFailures(chatId, [{ ...failure, messageId: "live-provisional-id" }]);
		await checker.renderFailures(chatId, [{ ...failure, messageId: turn[0]!.id }]);
		assert.equal(state.runs.length, 0, "no model call");
		assert.equal(state.delivered.length, 1);
		assert.deepEqual(record(chatId).assistantChecks![0]!.failureKeys, [`${renderFailureKey(failure)}@${turn[0]!.id}`]);
	});

	it("one check per session at a time: turns that settle meanwhile are checked together afterwards", async () => {
		const first = [prose("第一轮")], second = [prose("第二轮")], third = [prose("第三轮")];
		const chatId = session([learner("go"), ...first, ...second, ...third]);
		const gate = deferred<AssistantFinding[]>();
		let call = 0;
		const { checker, state } = harness({ findings: () => (call++ === 0 ? gate.promise : []) });
		const running = checker.turnSettled(chatId, idsOf(first));
		await new Promise((resolve) => setImmediate(resolve));
		void checker.turnSettled(chatId, idsOf(second));
		void checker.turnSettled(chatId, idsOf(third));
		assert.equal(state.runs.length, 1, "the second and third wait");
		gate.resolve([]);
		await running;
		assert.equal(state.runs.length, 2);
		assert.equal(state.peak, 1, "never two model calls at once");
		assert.ok(state.runs[1]!.prompt.includes("第二轮") && state.runs[1]!.prompt.includes("第三轮"));
	});

	it("a session deleted mid-check is dropped: the call is cancelled and nothing is saved or sent", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({
			findings: (run) => new Promise((_, reject) => run.signal!.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })))),
		});
		const running = checker.turnSettled(chatId, idsOf(turn));
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(abortAssistantCheck(chatId), true);
		await running;
		assert.equal(record(chatId).assistantChecks, undefined);
		assert.equal(state.delivered.length, 0);
	});
});

describe("what happens to the findings", () => {
	it("a render failure and an error the review found are two checks, each redone at once with its own note", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		// A presentation finding saved without a severity reads as an error.
		const { checker, state } = harness({ findings: [diagnosis, presentation] });
		const events: string[] = [];
		const stop = subscribe((event) => { if (event.type === "assistant-checks-changed" && event.chatId === chatId) events.push(event.type); });
		await checker.renderFailures(chatId, []); // nothing reported: no-op
		assert.equal(events.length, 0);
		state.running = true;
		await checker.renderFailures(chatId, [failure]);
		state.running = false;
		await checker.turnSettled(chatId, idsOf(turn));
		stop();
		const key = `${renderFailureKey(failure)}@${turn[0]!.id}`;
		const checks = record(chatId).assistantChecks!;
		assert.equal(checks.length, 2);
		const rendered = checks.find((check) => check.failureKeys)!;
		const reviewed = checks.find((check) => !check.failureKeys)!;
		assert.deepEqual(rendered.findings, [undiagnosed], "the review's own render diagnosis is dropped");
		assert.deepEqual(reviewed.findings, [{ ...presentation, severity: "error" }]);
		for (const check of checks) {
			assert.equal(check.messageId, turn[0]!.id);
			assert.deepEqual(check.redos!.map((redo) => [redo.id, redo.via, redo.findings, redo.steerId]), [["r_1", "now", [0], assistantSteerId(check.id, "r_1")]]);
		}
		assert.equal(state.delivered.length, 2);
		const fix = state.delivered.find((note) => (note.details as { checkId: string }).checkId === rendered.id)!;
		assert.equal(fix.customType, "assistant-check");
		assert.deepEqual(fix.details, { chatId, checkId: rendered.id, failureKeys: [key] });
		assert.ok(fix.content.startsWith(ASSISTANT_NOTE_INTRO));
		assert.ok(fix.content.includes("TeX compilation failed: Extra }, or forgotten $."));
		assert.ok(fix.content.includes("\\draw (0,0) to[V, l=$u_O=\\pm U_Z$] (0,3);"));
		assert.equal(fix.content.includes("Likely cause"), false, "a reported failure is not diagnosed");
		const other = state.delivered.find((note) => (note.details as { checkId: string }).checkId === reviewed.id)!;
		assert.deepEqual(other.details, { chatId, checkId: reviewed.id, failureKeys: [] });
		assert.ok(other.content.includes("1. (presentation) “见上图”没有图。"));
		assert.ok(events.length >= 2, "each save and redo is announced");
		assert.deepEqual(checker.list(chatId)!.map((view) => view.findings.map((finding) => [finding.severity, finding.status])), [[["error", "fixing"]], [["error", "fixing"]]]);
	});

	it("a content finding (a warning by default) only makes a card: the teacher is not woken", async () => {
		const turn = [prose("所以 $T_2 \\approx (R_{w1}+R_3)C\\ln(\\dots)$。")];
		const chatId = session([learner("推导周期"), ...turn]);
		const { checker, state } = harness({ findings: [content] });
		await checker.turnSettled(chatId, idsOf(turn));
		assert.equal(state.delivered.length, 0);
		assert.deepEqual(record(chatId).assistantChecks, [{ id: "ac_test_0", messageId: turn[0]!.id, at: "2026-12-04T10:00:00.000Z", findings: [{ ...content, severity: "warning" }] }]);
	});

	it("when automatic turns are not allowed for the connection, the findings stay on the card", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ findings: [diagnosis], automatic: false });
		await checker.renderFailures(chatId, [failure]);
		assert.equal(state.delivered.length, 0);
		assert.equal(record(chatId).assistantChecks![0]!.manual, "background-off");
	});

	it("with no assistant model, a recorded failure still reaches the teacher, undiagnosed, and nothing is billed", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ engine: "refused" });
		await checker.renderFailures(chatId, [failure]);
		assert.equal(state.runs.length, 0);
		assert.equal(state.delivered.length, 1);
		assert.ok(state.delivered[0]!.content.includes("TeX compilation failed: Extra }, or forgotten $."));
		assert.equal(state.delivered[0]!.content.includes("Likely cause"), false);
		assert.deepEqual(record(chatId).assistantChecks![0]!.findings, [undiagnosed]);
		assert.equal(record(chatId).turns, undefined);
		// With no model and no failure there is nothing to say.
		const quiet = [prose("没有图的一轮")];
		const other = session([learner("go"), ...quiet]);
		await checker.turnSettled(other, idsOf(quiet));
		assert.equal(record(other).assistantChecks, undefined);
	});

	it("when the assistant's call fails, a failure reported meanwhile still reaches the teacher and the spent tokens are recorded", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ findings: () => { throw new Error("provider exploded"); } });
		const logged = console.error;
		console.error = () => undefined;
		try {
			state.running = true;
			await checker.renderFailures(chatId, [failure]);
			state.running = false;
			await checker.turnSettled(chatId, idsOf(turn));
		} finally { console.error = logged; }
		assert.equal(state.runs.length, 1);
		assert.equal(state.delivered.length, 1);
		assert.equal(record(chatId).turns!.length, 1);
	});

	it("each check's cost is recorded on the session as an assistant-check entry, unless the connection declined the request", async () => {
		const turn = [prose("讲解")];
		const chatId = session([learner("go"), ...turn]);
		const { checker } = harness({ findings: [] });
		await checker.turnSettled(chatId, idsOf(turn));
		const [usage] = record(chatId).turns!;
		assert.equal(usage!.kind, "assistant-check");
		assert.equal(usage!.messageId, turn[0]!.id);
		assert.equal(usage!.model, "faux:faux");
		assert.deepEqual(usage!.steps, [step]);
		const unbilledTurn = [prose("讲解")];
		const unbilled = session([learner("go"), ...unbilledTurn]);
		await harness({ engine: "unbilled" }).checker.turnSettled(unbilled, idsOf(unbilledTurn));
		assert.equal(record(unbilled).turns, undefined);
	});
});

describe("the card's life", () => {
	it("a finding whose note is on its way cannot be dismissed; once the note is in the transcript it reads fixed and can be hidden", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ findings: [diagnosis] });
		await checker.renderFailures(chatId, [failure]);
		assert.equal(checker.dismiss(chatId, "ac_test_0", 0), "busy");
		assert.equal(checker.list(chatId)![0]!.findings[0]!.status, "fixing");
		chatStore.saveMessages(chatId, [...record(chatId).messages, state.delivered[0]!]); // the wake persisted it
		assert.equal(checker.list(chatId)![0]!.findings[0]!.status, "fixed");
		assert.equal(checker.dismiss(chatId, "ac_test_0", 0), "ok");
		assert.deepEqual(checker.list(chatId), []);
		assert.equal(record(chatId).assistantChecks![0]!.findings[0]!.dismissedAt, "2026-12-04T10:00:00.000Z", "kept, so its failure is not handled again");
		await checker.renderFailures(chatId, [failure]);
		assert.equal(state.delivered.length, 1);
		assert.equal(checker.dismiss(chatId, "nope", 0), "not_found");
		assert.equal(checker.dismiss(chatId, "ac_test_0", 1), "not_found");
		assert.equal(checker.list("chat_missing"), null);
	});

	it("Redo now on a warning sends the teacher a note; a second click while it is on its way is busy", async () => {
		const turn = [prose("错的公式")];
		const chatId = session([learner("go"), ...turn]);
		const { checker, state } = harness({ findings: [content] });
		await checker.turnSettled(chatId, idsOf(turn));
		assert.equal(state.delivered.length, 0);
		assert.equal(await checker.redo(chatId, "ac_test_0", 0, "now"), "ok");
		assert.equal(state.delivered.length, 1);
		const note = state.delivered[0]!;
		assert.equal(note.id, assistantSteerId("ac_test_0", "r_1"));
		assert.ok(note.content.startsWith(`${ASSISTANT_NOTE_INTRO}\n\n1. (content) 公式符号错了。`));
		assert.equal(checker.list(chatId)![0]!.findings[0]!.status, "fixing");
		assert.equal(await checker.redo(chatId, "ac_test_0", 0, "now"), "busy");
		chatStore.saveMessages(chatId, [...record(chatId).messages, note]);
		assert.equal(checker.list(chatId)![0]!.findings[0]!.status, "fixed");
		assert.equal(await checker.redo(chatId, "ac_test_0", 1, "now"), "not_found");
		assert.equal(await checker.redo(chatId, "nope", 0, "now"), "not_found");
		assert.equal(checker.dismiss(chatId, "ac_test_0", 0), "ok");
		assert.equal(await checker.redo(chatId, "ac_test_0", 0, "now"), "not_found", "a dismissed finding is gone");
	});

	it("Redo next turn holds a tip's note for the learner's next turn; Redo now replaces it, and Dismiss withdraws it", async () => {
		const tip: AssistantFinding = { category: "presentation", severity: "tip", summary: "可以配一张波形图。", detail: "画出 u_O 的波形。" };
		const turn = [prose("讲解")];
		const chatId = session([learner("go"), ...turn]);
		const { checker, state } = harness({ findings: [tip, { ...tip, summary: "再举一个例子。" }] });
		await checker.turnSettled(chatId, idsOf(turn));
		assert.equal(await checker.redo(chatId, "ac_test_0", 0, "next-turn"), "ok");
		assert.equal(await checker.redo(chatId, "ac_test_0", 1, "next-turn"), "ok");
		assert.equal(await checker.redo(chatId, "ac_test_0", 1, "next-turn"), "ok", "already waiting: nothing new");
		assert.equal(record(chatId).assistantChecks![0]!.redos!.length, 2);
		assert.equal(state.delivered.length, 0);
		assert.deepEqual(checker.list(chatId)![0]!.findings.map((finding) => finding.status), ["next-turn", "next-turn"]);
		checker.restoreRepairs(chatId, false); // an automatic turn does not carry them
		assert.equal(state.delivered.length, 0);
		checker.restoreRepairs(chatId, true);
		assert.equal(state.delivered.length, 2);
		assert.ok(state.delivered[0]!.content.startsWith(`${ASSISTANT_NOTE_NEXT_TURN_INTRO}\n\n1. (presentation) 可以配一张波形图。`));
		// Redo now on the first replaces its waiting note.
		assert.equal(await checker.redo(chatId, "ac_test_0", 0, "now"), "ok");
		assert.equal(state.delivered.length, 3);
		assert.ok(state.delivered[2]!.content.startsWith(ASSISTANT_NOTE_INTRO));
		// Dismissing the second withdraws its waiting note.
		assert.equal(checker.dismiss(chatId, "ac_test_0", 1), "ok");
		assert.deepEqual(record(chatId).assistantChecks![0]!.redos!.map((redo) => [redo.id, redo.via, redo.findings]), [["r_3", "now", [0]]]);
	});

	it("with automatic turns off, a learner's Redo now answers send: the client sends it as the learner's own message", async () => {
		const turn = [prose("错的公式")];
		const chatId = session([learner("go"), ...turn]);
		const { checker, state } = harness({ findings: [content], automatic: false });
		await checker.turnSettled(chatId, idsOf(turn));
		assert.equal(record(chatId).assistantChecks![0]!.manual, undefined, "a warning is never redone automatically");
		assert.equal(await checker.redo(chatId, "ac_test_0", 0, "now"), "send");
		assert.equal(state.delivered.length, 0);
		assert.equal(record(chatId).assistantChecks![0]!.redos, undefined, "nothing is recorded as redone");
		assert.equal(checker.list(chatId)![0]!.findings[0]!.status, "open");
	});

	it("with a question open, Redo now corrects the teacher's words in place; the note saying what changed rides the learner's next turn", async () => {
		const question = { type: "toolCall", id: "q1", name: "explain", arguments: { question: "T2 等于多少？", correctAnswer: "(R_{w2}+R_3)C" } };
		const turn = [assistant([{ type: "text", text: "所以 T2 = (R_{w1}+R_3)C。" }, question])];
		const chatId = session([learner("推导周期"), ...turn]);
		const { checker, state } = harness({ findings: [content], correction: () => ({ edits: [{ messageId: turn[0]!.id, find: "R_{w1}", replace: "R_{w2}" }] }) });
		await checker.turnSettled(chatId, idsOf(turn));
		assert.equal(await checker.redo(chatId, "ac_test_0", 0, "now"), "ok");
		for (let i = 0; i < 50 && checker.list(chatId)![0]!.findings[0]!.status === "fixing"; i++) await new Promise((resolve) => setImmediate(resolve));
		assert.equal(state.corrections.length, 1);
		assert.equal(state.corrections[0]!.background, false, "a learner's click");
		assert.ok(state.corrections[0]!.run.prompt.includes("公式符号错了。"));
		const view = checker.list(chatId)![0]!.findings[0]!;
		assert.equal(view.status, "corrected");
		assert.deepEqual(view.edits, [{ messageId: turn[0]!.id, original: "R_{w1}", replacement: "R_{w2}" }]);
		const corrected = record(chatId).messages.find((message) => message.id === turn[0]!.id) as LhMessage & { content: Array<{ type: string; text?: string }> };
		assert.equal(corrected.content[0]!.text, "所以 T2 = (R_{w2}+R_3)C。");
		assert.equal(state.delivered.length, 0, "the question stays open: nothing wakes the teacher");
		checker.restoreRepairs(chatId, true);
		assert.equal(state.delivered.length, 1);
		assert.ok(state.delivered[0]!.content.startsWith("Teaching assistant correction:"));
	});
	it("a note that never reached the transcript is queued again before the next turn; a delivered one is not", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const first = harness({ findings: [diagnosis] });
		await first.checker.renderFailures(chatId, [failure]);
		const note = first.state.delivered[0]!;
		// A restart: a fresh checker, the queue gone, the check record still there.
		const second = harness();
		second.checker.restoreRepairs(chatId, false);
		assert.equal(second.state.delivered.length, 1);
		assert.equal(second.state.delivered[0]!.id, note.id);
		assert.equal(second.state.delivered[0]!.content, note.content);
		chatStore.saveMessages(chatId, [...record(chatId).messages, note]);
		second.checker.restoreRepairs(chatId, false);
		assert.equal(second.state.delivered.length, 1);
	});
});

describe("the learner's comment on a figure (Fix)", () => {
	const location = "The `tikz` figure, clicked at about 20% from the left and 70% from the top, near the labels: \"mid\".";
	const input = (messageId: string) => ({ messageId, comment: "标签 mid 和 D1/D2 重叠了", figure: { language: "tikz", source: TIKZ, location } });

	it("is a check of its own, marked as the learner's, and goes to the teacher at once with the figure's source", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness();
		assert.equal(await checker.comment(chatId, input(turn[0]!.id)), "ok");
		assert.equal(state.runs.length, 0, "no model call of the assistant's");
		const [check] = record(chatId).assistantChecks!;
		assert.equal(check!.origin, "learner");
		assert.equal(check!.messageId, turn[0]!.id);
		assert.deepEqual(check!.findings, [{ category: "comment", severity: "warning", summary: "标签 mid 和 D1/D2 重叠了", detail: location, figure: { language: "tikz", source: TIKZ, location } }]);
		assert.equal(state.delivered.length, 1);
		const note = state.delivered[0]!.content;
		assert.ok(note.startsWith(LEARNER_COMMENT_NOTE_INTRO));
		assert.ok(note.includes("1. (learner comment on a figure) 标签 mid 和 D1/D2 重叠了"));
		assert.ok(note.includes(`Where: ${location}`));
		assert.ok(note.includes("\\draw (0,0) to[V, l=$u_O=\\pm U_Z$] (0,3);"));
		assert.equal(checker.list(chatId)![0]!.origin, "learner");
	});

	it("an unknown message, or one that is not the teacher's, is refused", async () => {
		const chatId = session([learner("画电路"), prose(lesson)]);
		const { checker } = harness();
		assert.equal(await checker.comment(chatId, input("nope")), "not_found");
		assert.equal(await checker.comment(chatId, input(record(chatId).messages[0]!.id)), "not_found");
		assert.equal(await checker.comment("chat_missing", input("x")), "not_found");
		assert.equal(record(chatId).assistantChecks, undefined);
	});

	it("with automatic turns off it is sent as the learner's own words", async () => {
		const turn = [prose(lesson)];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ automatic: false });
		assert.equal(await checker.comment(chatId, input(turn[0]!.id)), "send");
		assert.equal(state.delivered.length, 0);
		assert.equal(assistantSendText([{ category: "comment", summary: "标签重叠了", detail: location }]), `标签重叠了\n\n(${location})`);
	});

	it("with a question open, the figure is changed in place as the learner asked, and the teacher's reason shows when it changed nothing", async () => {
		const question = { type: "toolCall", id: "q1", name: "explain", arguments: { question: "看图，u_O 的幅值是多少？", correctAnswer: "U_Z" } };
		const turn = [assistant([{ type: "text", text: lesson }, question])];
		const chatId = session([learner("画电路"), ...turn]);
		const { checker, state } = harness({ correction: () => ({ edits: [], reason: "标签没有重叠。" }) });
		assert.equal(await checker.comment(chatId, input(turn[0]!.id)), "ok");
		for (let i = 0; i < 50 && checker.list(chatId)![0]!.findings[0]!.status === "fixing"; i++) await new Promise((resolve) => setImmediate(resolve));
		assert.equal(state.corrections.length, 1);
		assert.equal(state.corrections[0]!.background, false, "the learner's own request");
		assert.ok(state.corrections[0]!.run.prompt.includes(LEARNER_COMMENT_CORRECTION_HEADER));
		assert.ok(state.corrections[0]!.run.prompt.includes("标签 mid 和 D1/D2 重叠了"));
		const [view] = checker.list(chatId)!;
		assert.equal(view!.origin, "learner");
		assert.deepEqual([view!.findings[0]!.status, view!.findings[0]!.reason], ["unchanged", "标签没有重叠。"]);
		assert.equal(state.delivered.length, 0);
	});
});
