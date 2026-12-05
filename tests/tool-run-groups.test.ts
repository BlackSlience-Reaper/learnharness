/**
 * Groups in the teacher's turn (components/tool-run-groups.ts): which rows
 * fold into one summary row, and what that row says.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LhViewPart } from "../src/core/view.ts";
import { groupToolRuns, pluginCallDispatched, runLiveLabel, runRole, runRoles, runSummary, type RunCheck, type RunContext, type RunItem } from "../components/tool-run-groups.ts";

const ctx = (over: Partial<RunContext> = {}): RunContext => ({
	reserved: new Set(["demo", "visual", "show_image", "memory_commit", "research", "pdf", "probe_done", "quiz", "probe", "explain", "plan_init", "offer_practice"]),
	customRenderers: new Set(["fancy"]),
	dispatched: () => false,
	stepCarries: () => false,
	checksAt: () => undefined,
	malformed: () => false,
	...over,
});
const tool = (name: string, state = "output-available", extra: Partial<LhViewPart> = {}): LhViewPart => ({ type: `tool-${name}`, state, toolCallId: name, ...extra });
const think = (extra: Partial<LhViewPart> = {}): LhViewPart => ({ type: "reasoning", text: "…", ...extra });
const step: LhViewPart = { type: "step-start" };
const text = (t: string): LhViewPart => ({ type: "text", text: t });
const plan: LhViewPart = { type: "data-plan-block", data: {} };
const check = (...statuses: string[]): RunCheck => ({ findings: statuses.map((status) => ({ status })) });
/** Rows of the parts alone (the turn's end, index parts.length, carries nothing). */
const rows = (parts: LhViewPart[], c = ctx()) => groupToolRuns(runRoles(parts, c)).filter((row) => !(row.kind === "part" && row.index === parts.length));
const items = (parts: LhViewPart[], c = ctx()): RunItem[] => parts.map((part, i) => ({ role: runRole(part, i, c), part }));

describe("turn groups", () => {
	it("fold thinking before, between and after the calls, keeping the leading hairline outside", () => {
		const parts = [step, think(), tool("memory_read"), step, think(), tool("find"), step, think(), text("Here is what I found.")];
		assert.deepEqual(rows(parts), [
			{ kind: "part", index: 0 },
			{ kind: "group", indices: [1, 2, 3, 4, 5, 6, 7] },
			{ kind: "part", index: 8 },
		]);
	});

	it("group any run of working rows, even thinking alone or thinking with a retry", () => {
		assert.deepEqual(rows([think(), text("Hi")]), [{ kind: "group", indices: [0] }, { kind: "part", index: 1 }]);
		const retry = tool("probe", "output-error", { errorText: "bad args" });
		assert.deepEqual(rows([think(), retry, step, think(), text("Hi")]), [{ kind: "group", indices: [0, 1, 2, 3] }, { kind: "part", index: 4 }]);
	});

	it("leave a hairline after the last member outside the group", () => {
		assert.deepEqual(rows([tool("read"), step, text("Done")]), [
			{ kind: "group", indices: [0] }, { kind: "part", index: 1 }, { kind: "part", index: 2 },
		]);
	});

	it("fold the plan, the assessment, answered questions and dispatches", () => {
		const c = ctx();
		assert.equal(runRole(tool("plan_init"), 0, c), "plan");
		assert.equal(runRole(plan, 0, c), "plan");
		assert.equal(runRole(tool("probe_done"), 0, c), "assessment");
		assert.equal(runRole(tool("quiz"), 0, c), "question");
		assert.equal(runRole(tool("research"), 0, c), "dispatch");
		assert.equal(runRole(tool("pdf", "input-streaming"), 0, c), "dispatch");
		// A question waiting in the dock renders nothing here: it rides along.
		assert.equal(runRole(tool("quiz", "input-available"), 0, c), "glue");
		assert.deepEqual(rows([think(), tool("probe_done"), step, think(), tool("plan_init"), plan, tool("quiz")]), [{ kind: "group", indices: [0, 1, 2, 3, 4, 5, 6] }]);
	});

	it("break at prose, recaps, a malformed question, a side entry or teach divider, and the cards that stay visible", () => {
		for (const part of [text("Look:"), think({ recap: true }), tool("demo"), tool("memory_commit"), tool("offer_practice"), tool("fancy")]) {
			assert.equal(runRole(part, 0, ctx()), "break", part.type);
		}
		assert.equal(runRole(tool("quiz", "input-available"), 0, ctx({ malformed: () => true })), "break");
		assert.equal(runRole({ ...tool("plugin_ask"), pluginQuestion: { status: "unreadable" } as LhViewPart["pluginQuestion"] }, 0, ctx()), "break");
		assert.equal(runRole(step, 1, ctx({ stepCarries: (i) => i === 1 })), "break");
	});

	it("fold a check once every finding is settled, at a step boundary or the turn's end", () => {
		const checks = new Map<number, RunCheck[]>([[1, [check("fixed", "next-turn")]], [3, [check("corrected")]]]);
		const c = ctx({ checksAt: (i) => checks.get(i) });
		assert.deepEqual(groupToolRuns(runRoles([tool("read"), step, tool("grep")], c)), [{ kind: "group", indices: [0, 1, 2, 3] }]);
		for (const status of ["open", "fixing", "failed", "unchanged"]) {
			const open = ctx({ checksAt: (i) => (i === 1 ? [check("fixed", status)] : undefined) });
			assert.equal(runRole(step, 1, open), "break", status);
		}
	});

	it("take plugin tools as the plain row or a dispatch", () => {
		assert.equal(runRole(tool("plugin_lookup"), 0, ctx()), "tool");
		assert.equal(runRole(tool("plugin_lookup", "output-available", { background: { pluginId: "p", taskId: "t", status: "running" } }), 0, ctx()), "dispatch");
		assert.equal(runRole(tool("plugin_lookup"), 0, ctx({ dispatched: () => true })), "dispatch");
	});

	it("say one phrase per kind in order of first use", () => {
		const parts = [
			think(), tool("memory_read"), think(), tool("memory_read"), tool("probe", "output-error", { errorText: "x" }),
		];
		assert.equal(runSummary(items(parts)), "Thought 2 times, read memory 2 times, retried once");
		assert.equal(runSummary(items([tool("read"), tool("read"), tool("grep"), tool("grep"), tool("ls"), tool("ls")])),
			"Read 2 files, ran 2 content searches, listed 2 directories");
	});

	it("name the plan, the assessment, questions, dispatches and fixes", () => {
		const assessment = tool("probe_done", "output-available", { input: { assessment: { strands: [1, 2, 3, 4, 5] } } });
		assert.equal(runSummary(items([assessment, tool("plan_init"), plan])), "Assessed 5 strands, proposed a plan");
		assert.equal(runSummary(items([tool("quiz"), tool("probe"), tool("research"), tool("pdf"), tool("pdf")])),
			"Asked 2 questions, dispatched research, dispatched PDF reader 2 times");
		assert.equal(runSummary([{ role: "check", checks: [check("fixed", "corrected", "next-turn")] }]), "Fixed 2 issues, left 1 for next turn");
	});

	it("show three phrases, then count the rows behind the rest", () => {
		const parts = [think(), tool("read"), tool("grep"), tool("ls"), tool("ls"), tool("quiz")];
		assert.equal(runSummary(items(parts)), "Thought, read 1 file, ran 1 content search, and 3 more actions");
		assert.equal(runSummary(items([think(), tool("read"), tool("grep"), tool("quiz")])), "Thought, read 1 file, ran 1 content search, and 1 more action");
	});

	it("leave the running row out of the summary and name it in the live label", () => {
		const running = tool("memory_read", "input-streaming");
		assert.equal(runSummary(items([tool("read"), running])), "Read 1 file");
		assert.equal(runSummary(items([running])), "");
		assert.equal(runSummary(items([tool("read"), think()]), true), "Read 1 file");
		assert.equal(runLiveLabel(running), "Reading memory…");
		assert.equal(runLiveLabel(think()), "Thinking…");
		assert.equal(runLiveLabel(tool("read")), null);
	});

	it("read a plugin dispatch the way the tool renderer does", () => {
		assert.equal(pluginCallDispatched(tool("x"), [{ kind: "plugin", toolCallId: "x" }]), true);
		assert.equal(pluginCallDispatched(tool("x", "output-available", { result: { content: [], details: { jobId: "j", dispatched: true }, isError: false } }), []), true);
		assert.equal(pluginCallDispatched(tool("x"), [{ kind: "research", toolCallId: "x" }]), false);
	});
});
