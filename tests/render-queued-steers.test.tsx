/**
 * The queued-steer indicator's pins (composer steering, owner arc
 * 2026-10-03): the quiet one-liners above the composer shell, and the
 * visibleQueuedSteers fold that decides which queued steers still show.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { QueuedSteersBody } from "../components/queued-steers.tsx";
import { visibleQueuedSteers } from "../components/session-core.ts";

describe("QueuedSteersBody (the quiet queue above the composer)", () => {
	it("renders one truncated right-aligned line per queued steer — no background, no container chrome", () => {
		const html = renderToStaticMarkup(
			<QueuedSteersBody
				steers={[
					{ id: "steer_a", text: "also cover Venus while you are at it, please and thank you" },
					{ id: "steer_b", text: "short one" },
				]}
			/>,
		);
		assert.match(html, /data-testid="queued-steers"/);
		assert.equal(html.match(/<span/g)?.length, 2, "one span per steer");
		assert.match(html, /truncate/, "single-line truncation with ellipsis");
		assert.match(html, /items-end/, "right-aligned stack");
		assert.match(html, /max-w-\[240px\]/, "fixed-width stash");
		assert.match(html, /muted-foreground\/60/, "quiet, roughly half opacity");
		assert.doesNotMatch(html, /bg-|border|rounded/, "no background, no container");
		assert.match(html, /also cover Venus/, "the text rides the line");
	});

	it("empty queue renders nothing", () => {
		assert.equal(renderToStaticMarkup(<QueuedSteersBody steers={[]} />), "");
		assert.equal(renderToStaticMarkup(<QueuedSteersBody steers={[]} onEdit={() => {}} onSendNow={() => {}} />), "");
	});

	it("without the handlers a line is read-only — no buttons (a question owns the dock)", () => {
		const steers = [{ id: "steer_a", text: "a" }];
		for (const html of [
			renderToStaticMarkup(<QueuedSteersBody steers={steers} />),
			renderToStaticMarkup(<QueuedSteersBody steers={steers} onEdit={() => {}} />),
			renderToStaticMarkup(<QueuedSteersBody steers={steers} onSendNow={() => {}} />),
		]) {
			assert.doesNotMatch(html, /<button/);
			assert.doesNotMatch(html, /queued-steer-edit|queued-steer-send-now/);
		}
	});

	it("with the handlers every line carries Edit and Send now — always visible, quiet, no chrome", () => {
		const html = renderToStaticMarkup(
			<QueuedSteersBody
				steers={[{ id: "steer_a", text: "first" }, { id: "steer_b", text: "second" }]}
				onEdit={() => {}}
				onSendNow={() => {}}
			/>,
		);
		assert.equal(html.match(/data-testid="queued-steer"/g)?.length, 2, "one row per steer");
		assert.equal(html.match(/<span/g)?.length, 2, "the text line itself is unchanged");
		assert.equal(html.match(/data-testid="queued-steer-edit"/g)?.length, 2);
		assert.equal(html.match(/data-testid="queued-steer-send-now"/g)?.length, 2);
		assert.equal(html.match(/aria-label="Edit"/g)?.length, 2);
		assert.equal(html.match(/aria-label="Send now"/g)?.length, 2);
		assert.equal(html.match(/type="button"/g)?.length, 4, "never a form submit");
		assert.match(html, /lucide-pencil/, "the pencil");
		assert.match(html, /lucide-corner-down-left/, "the Enter glyph marks Send now");
		assert.match(html, /hover:text-foreground/, "brightens on hover");
		assert.doesNotMatch(html, /opacity-0|group-hover|invisible|class="[^"]*\bhidden\b/, "always visible, not hover-revealed");
		assert.doesNotMatch(html, /bg-|border|rounded/, "still no background, no container");
		assert.ok(html.indexOf("queued-steer-edit") < html.indexOf("queued-steer-send-now"), "Edit, then Send now");
	});
});

describe("visibleQueuedSteers (the fold: a line dies when its card lands)", () => {
	it("a queued steer stays visible until its id lands in the messages", () => {
		const queue = [
			{ id: "steer_a", text: "a" },
			{ id: "steer_b", text: "b" },
		];
		const before = visibleQueuedSteers(queue, [{ id: "msg_1" } as never]);
		assert.equal(before.length, 2, "nothing landed yet — both lines show");
		const after = visibleQueuedSteers(queue, [
			{ id: "msg_1" } as never,
			{ id: "steer_a", role: "user", content: "a" } as never,
		]);
		assert.deepEqual(after.map((s) => s.id), ["steer_b"], "the drained steer's line dropped");
	});
});
