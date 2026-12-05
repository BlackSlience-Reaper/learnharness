/**
 * Tool-call groups in the teacher's turn (components/tool-run-groups.ts):
 * which rows fold into one summary row, and what that row says.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LhViewPart } from "../src/core/view.ts";
import { groupToolRuns, pluginCallDispatched, runLiveLabel, runRole, runSummary, type RunContext } from "../components/tool-run-groups.ts";

const ctx = (over: Partial<RunContext> = {}): RunContext => ({
	reserved: new Set(["demo", "visual", "show_image", "memory_commit", "quiz", "explain", "plan_init"]),
	customRenderers: new Set(["fancy"]),
	dispatched: () => false,
	stepCarries: () => false,
	...over,
});
const tool = (name: string, state = "output-available", extra: Partial<LhViewPart> = {}): LhViewPart => ({ type: `tool-${name}`, state, toolCallId: name, ...extra });
const think = (extra: Partial<LhViewPart> = {}): LhViewPart => ({ type: "reasoning", text: "…", ...extra });
const step: LhViewPart = { type: "step-start" };
const text = (t: string): LhViewPart => ({ type: "text", text: t });
const rows = (parts: LhViewPart[], c = ctx()) => groupToolRuns(parts.map((p, i) => runRole(p, i, c)));

describe("tool-call groups", () => {
	it("fold thinking before, between and after the calls, keeping the leading hairline outside", () => {
		const parts = [step, think(), tool("memory_read"), step, think(), tool("find"), step, think(), text("Here is what I found.")];
		assert.deepEqual(rows(parts), [
			{ kind: "part", index: 0 },
			{ kind: "group", indices: [1, 2, 3, 4, 5, 6, 7] },
			{ kind: "part", index: 8 },
		]);
	});

	it("group a single call, but leave a thinking-only run as it was", () => {
		assert.deepEqual(rows([think(), tool("ls"), think()]), [{ kind: "group", indices: [0, 1, 2] }]);
		assert.deepEqual(rows([think(), step, think(), text("Hi")]), [
			{ kind: "part", index: 0 }, { kind: "part", index: 1 }, { kind: "part", index: 2 }, { kind: "part", index: 3 },
		]);
	});

	it("leave a hairline after the last member outside the group", () => {
		assert.deepEqual(rows([tool("read"), step, text("Done")]), [
			{ kind: "group", indices: [0] }, { kind: "part", index: 1 }, { kind: "part", index: 2 },
		]);
	});

	it("break at prose, cards, recaps and a step boundary that shows something", () => {
		assert.deepEqual(rows([tool("read"), tool("demo"), tool("grep")]), [
			{ kind: "group", indices: [0] }, { kind: "part", index: 1 }, { kind: "group", indices: [2] },
		]);
		assert.deepEqual(rows([tool("read"), think({ recap: true }), tool("grep")]), [
			{ kind: "group", indices: [0] }, { kind: "part", index: 1 }, { kind: "group", indices: [2] },
		]);
		const carries = ctx({ stepCarries: (i) => i === 1 });
		assert.deepEqual(rows([tool("read"), step, tool("grep")], carries), [
			{ kind: "group", indices: [0] }, { kind: "part", index: 1 }, { kind: "group", indices: [2] },
		]);
		assert.deepEqual(rows([tool("read"), text("Look:"), tool("grep")]), [
			{ kind: "group", indices: [0] }, { kind: "part", index: 1 }, { kind: "group", indices: [2] },
		]);
	});

	it("let empty text and retries ride inside a run", () => {
		const retry = tool("quiz", "output-error", { errorText: "bad args" });
		assert.deepEqual(rows([tool("read"), text("  "), retry, tool("read")]), [{ kind: "group", indices: [0, 1, 2, 3] }]);
		// An abort is not a retry: a question tool stays a card.
		assert.equal(runRole(tool("quiz", "output-error", { errorText: "Operation aborted" }), 0, ctx()), "break");
	});

	it("take plugin tools only when they fall back to the plain row", () => {
		assert.equal(runRole(tool("plugin_lookup"), 0, ctx()), "tool");
		assert.equal(runRole(tool("fancy"), 0, ctx()), "break");
		assert.equal(runRole(tool("plugin_lookup", "output-available", { background: { pluginId: "p", taskId: "t", status: "running" } }), 0, ctx()), "break");
		assert.equal(runRole(tool("plugin_lookup"), 0, ctx({ dispatched: () => true })), "break");
		assert.equal(runRole({ ...tool("plugin_ask"), pluginQuestion: { status: "unreadable" } as LhViewPart["pluginQuestion"] }, 0, ctx()), "break");
	});

	it("say one phrase per tool kind in order of first use, retries last", () => {
		const parts = [
			tool("memory_read"), think(), tool("memory_read"), tool("find"), tool("list_sessions"), tool("ls"), tool("list_propositions"),
			tool("quiz", "output-error", { errorText: "x" }),
		];
		assert.equal(runSummary(parts), "Read memory 2 times, ran 1 file search, listed sessions, listed 1 directory, checked 1 session, 1 retry");
		assert.equal(runSummary([tool("read"), tool("read"), tool("grep"), tool("grep"), tool("ls"), tool("ls"), tool("plugin_lookup")]),
			"Read 2 files, ran 2 content searches, listed 2 directories, used plugin_lookup");
	});

	it("leave the running call out of the summary and name it in the live label", () => {
		const running = tool("memory_read", "input-streaming");
		assert.equal(runSummary([tool("read"), running]), "Read 1 file");
		assert.equal(runSummary([running]), "");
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
