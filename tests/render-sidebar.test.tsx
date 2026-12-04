/**
 * Session-row render tests — the picker's status language: the braille
 * spinner while a teach turn is in flight (owner, minimal-color round), and
 * at rest the dot at the row's far right (2026-12-04) — red for a failed
 * response, blue for unread output, yellow for input wanted, one dot per
 * row in that order. Idle renders nothing; phases stay unsignalled (they
 * only advance). Pure function of the list item plus the unread flag, so
 * SSR of <SessionRow> pins every visible state. Same tsx classic-JSX shim
 * as render-cards.test.tsx.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SessionRow, sessionDotState, timeAgo } from "../components/sidebar.tsx";
import type { ChatListItem } from "../src/core/index.ts";

function item(overrides: Partial<ChatListItem>): ChatListItem {
	return {
		id: "c1",
		title: "Test session",
		kind: "teach",
		projectId: "default",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-02T00:00:00.000Z",
		messageCount: 4,
		phase: "probe",
		pendingQuestion: false,
		pendingProblem: false,
		pendingPlan: false,
		pendingPluginQuestion: false,
		failed: false,
		busy: false,
		compacting: false,
		...overrides,
	};
}

function render(chat: ChatListItem, active = false) {
	return renderToStaticMarkup(<SessionRow chat={chat} active={active} onOpen={() => {}} />);
}

describe("SessionRow", () => {
	it("no phase strips, no phase colors — the retired decoration", () => {
		const html = render(item({ phase: "teach" }));
		assert.ok(!html.includes("phase-strip"), "strip removed by design (too busy)");
		assert.ok(!html.includes("bg-phase-"), "phase fills are retired app-wide");
		assert.ok(!html.includes("border-phase-"), "phase rings are retired app-wide");
	});

	it("compact rows use monospace, hide metadata and preserve the practice icon and spinner", () => {
		const chat = item({ kind: "practice", pendingQuestion: true, busy: true });
		const html = renderToStaticMarkup(<SessionRow chat={chat} active={false} compact onOpen={() => {}} />);
		assert.match(html, /\bh-8\b/);
		assert.match(html, /\bfont-ui\b[^>]*>Test session/);
		assert.match(html, /hover:bg-accent/);
		assert.doesNotMatch(html, /transition-colors|duration-\d/);
		assert.doesNotMatch(html, /Waiting for input|2026-01-02|session-dot/);
		assert.match(html, /braille-spinner/);
		assert.match(html, /aria-label="Practice session"/);
	});

	it("idle session: NO indicator — absence is the state", () => {
		for (const phase of ["probe", "plan", "teach"] as const) {
			const html = render(item({ phase }));
			assert.ok(!html.includes("session-dot"), "no dot — nothing wants attention");
			assert.ok(!html.includes("braille-spinner"), "idle never shows the spinner");
		}
	});

	it("a pending question renders the yellow dot next to the meta text", () => {
		const html = render(item({ phase: "teach", pendingQuestion: true }));
		assert.match(html, /data-testid="session-dot" data-state="input"/);
		assert.match(html, /aria-label="Needs input"/);
		assert.match(html, /session-dot[^"]*\bbg-warning\b/);
		assert.ok(!html.includes("braille-spinner"), "the spinner is reserved for working");
		assert.ok(html.includes("Waiting for input"), "the meta line's text");
		assert.ok(!html.includes("Waiting for your answer"), "old wording is gone");
	});

	it("a working session (turn in flight) renders the braille spinner — the ONLY indicator", () => {
		const html = render(item({ phase: "plan", busy: true }));
		assert.ok(html.includes('data-testid="braille-spinner"'), "the spinner");
		assert.ok(html.includes("braille-frame"), "CSS-animated frames");
		assert.ok((html.match(/class="braille-frame"/g) ?? []).length === 10, "all ten frames");
		assert.ok(html.includes('data-frame="0"'), "frame 0 leads (static fallback)");
		assert.ok(html.includes("Working"), "accessible label");
		assert.ok(!html.includes("bg-attention"), "no colored state fill — monochrome by design");
	});

	it("busy does not double-signal background agents (that is the sidebar section's channel)", () => {
		// The narrowing lives in the API route (busy = isTurnRunning only);
		// the row itself just renders busy faithfully. Pinned here so the
		// contract can't silently re-widen: an extraction-only "working"
		// row would be a double signal.
		const html = render(item({ busy: true, pendingQuestion: false }));
		assert.ok(html.includes("Working"), "the spinner's label names the turn, not agents");
	});

	it("the meta line: state replaces the count when the state is the useful fact", () => {
		// Local noon: timeAgo renders the local date, so a fixed UTC instant
		// lands on 2026-01-01 west of UTC.
		const awaiting = render(item({ pendingQuestion: true, updatedAt: new Date(2026, 0, 2, 12).toISOString() }));
		assert.ok(awaiting.includes("Waiting for input · 2026-01-02"), "awaiting meta keeps the existing date");
		assert.ok(!awaiting.includes("messages"), "count yields to the state");
		assert.ok(!awaiting.includes("braille-spinner"), "…and the spinner stays off");

		const working = render(item({ busy: true }));
		assert.ok(working.includes("Working…"), "working meta");

		// Owner, typography round 5: the message count is dropped — it
		// informed no decision. Idle meta is just how long ago.
		const idle = render(item({ title: "Partial derivatives", messageCount: 7 }));
		assert.ok(idle.includes("Partial derivatives"));
		assert.ok(!idle.includes("messages"), "the count is gone (flip-flop: one line in sessionMeta)");
		assert.match(idle, /\d{4}-\d{2}-\d{2}/, "idle shows the ISO date");
	});

	it("pending questions use the same wording for teach and practice with recent and old dates", () => {
		for (const kind of ["teach", "practice"] as const) {
			for (const updatedAt of [new Date().toISOString(), "2025-06-02T12:00:00.000Z"]) {
				const html = render(item({ kind, pendingQuestion: true, updatedAt }));
				assert.ok(html.includes(`Waiting for input · ${timeAgo(updatedAt)}`));
				assert.ok(!html.includes("Waiting for your answer"));
			}
		}
	});

	it("compacting retains priority over pending input", () => {
		const html = render(item({ compacting: true, pendingQuestion: true }));
		assert.match(html, /Compacting context ·/);
		assert.doesNotMatch(html, /Waiting for input/);
	});

	it("active row is visually marked by the background alone (owner, round 5: no weight change)", () => {
		const html = render(item({}), true);
		assert.ok(html.includes("bg-accent"), "active background");
		assert.ok(!html.includes("font-medium"), "weight is not a second channel doing the same job");
	});
});

describe("SessionRow status dot (2026-12-04)", () => {
	const dotOf = (html: string) => /data-testid="session-dot" data-state="(\w+)"/.exec(html)?.[1] ?? null;

	it("every input-wanted state is yellow", () => {
		for (const flag of ["pendingQuestion", "pendingProblem", "pendingPlan", "pendingPluginQuestion"] as const) {
			assert.equal(dotOf(render(item({ [flag]: true }))), "input", flag);
		}
	});

	it("unread output is blue; a failed response is red", () => {
		const unread = renderToStaticMarkup(<SessionRow chat={item({})} active={false} unread onOpen={() => {}} />);
		assert.equal(dotOf(unread), "unread");
		assert.match(unread, /aria-label="Unread output"/);
		assert.match(unread, /session-dot[^"]*\bbg-unread\b/);

		const failed = render(item({ failed: true }));
		assert.equal(dotOf(failed), "error");
		assert.match(failed, /aria-label="Error"/);
		assert.match(failed, /session-dot[^"]*\bbg-error\b/);
	});

	it("one dot per row: red over blue over yellow", () => {
		assert.equal(sessionDotState(item({ failed: true, pendingQuestion: true }), true), "error");
		assert.equal(sessionDotState(item({ pendingQuestion: true }), true), "unread");
		assert.equal(sessionDotState(item({ pendingQuestion: true }), false), "input");
		assert.equal(sessionDotState(item({}), false), null);
		const html = renderToStaticMarkup(<SessionRow chat={item({ failed: true, pendingQuestion: true })} active={false} unread onOpen={() => {}} />);
		assert.equal((html.match(/data-testid="session-dot"/g) ?? []).length, 1);
	});

	it("no dot while a turn or a compaction runs — the spinner is that state", () => {
		for (const live of [{ busy: true }, { compacting: true }]) {
			const html = renderToStaticMarkup(<SessionRow chat={item({ failed: true, pendingQuestion: true, ...live })} active={false} unread onOpen={() => {}} />);
			assert.equal(dotOf(html), null);
			assert.match(html, /braille-spinner/);
		}
	});

	it("the dot sits at the far right, after the practice badge, in compact rows too", () => {
		const html = renderToStaticMarkup(<SessionRow chat={item({ kind: "practice", pendingProblem: true })} active={false} compact onOpen={() => {}} />);
		assert.equal(dotOf(html), "input");
		assert.ok(html.indexOf('aria-label="Practice session"') < html.indexOf('data-testid="session-dot"'));
		assert.match(html, /data-testid="session-dot"[^>]*><\/span><\/button>$/, "the row's last child");
	});

	it("the open row keeps its yellow and red dots", () => {
		assert.equal(dotOf(render(item({ pendingQuestion: true }), true)), "input");
		assert.equal(dotOf(render(item({ failed: true }), true)), "error");
	});
});

describe("timeAgo", () => {
	const now = new Date("2026-01-02T12:00:00.000Z");

	it("just now / minutes / hours / days, then the ISO date (owner, round 5)", () => {
		assert.equal(timeAgo("2026-01-02T11:59:30.000Z", now), "just now");
		assert.equal(timeAgo("2026-01-02T11:55:00.000Z", now), "5m ago");
		assert.equal(timeAgo("2026-01-02T09:00:00.000Z", now), "3h ago");
		assert.equal(timeAgo("2025-12-31T12:00:00.000Z", now), "2d ago");
		// Local noon, so the local date is 2025-06-02 in every time zone.
		const old = new Date(2025, 5, 2, 12).toISOString();
		assert.equal(timeAgo(old, now), "2025-06-02", "beyond a week: ISO — unambiguous, sortable");
	});

	it("negative drift (clock skew) reads as just now, never a future date", () => {
		assert.equal(timeAgo("2026-01-02T12:01:00.000Z", now), "just now");
	});
});

describe("SessionRow practice badge (practice sessions, 2026-10-04)", () => {
	it("a practice row carries the dumbbell badge and the unified Working meta while busy (owner, 2026-10-10)", () => {
		const html = render(item({ kind: "practice", busy: true }));
		assert.match(html, /Working…/);
		assert.doesNotMatch(html, /Practicing…/);
		assert.match(html, /aria-label="Practice session"/);
	});

	it("a teaching row carries neither", () => {
		const html = render(item({}));
		assert.doesNotMatch(html, /Practice session/);
		assert.doesNotMatch(html, /Practicing…/);
	});

	it("busy teaching rows say the same unified Working", () => {
		const html = render(item({ busy: true }));
		assert.match(html, /Working…/);
	});

	it("a practice row with a posed problem says the problem is waiting", () => {
		const html = render(item({ kind: "practice", pendingProblem: true }));
		assert.match(html, /Problem waiting ·/);
	});
});

describe("SessionRow while its title is being regenerated", () => {
	it("pulses the title only while pending", () => {
		const chat = item({ title: "Naming me" });
		const idle = renderToStaticMarkup(<SessionRow chat={chat} active={false} onOpen={() => {}} />);
		const pending = renderToStaticMarkup(<SessionRow chat={chat} active={false} titlePending onOpen={() => {}} />);
		assert.doesNotMatch(idle, /animate-pulse/);
		assert.match(pending, /animate-pulse[^>]*>Naming me/);
	});
});
