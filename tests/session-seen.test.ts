/**
 * Read marks behind the sidebar's unread dot (components/session-seen.ts):
 * first sight reads as read, the open session is always seen, a mark never
 * moves backwards, and two windows' marks merge by the later time.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dropSeenMarks, isUnread, markSeen, mergeSeenMarks, parseSeenMarks, reconcileSeenMarks } from "../components/session-seen.ts";

const T1 = "2026-12-04T10:00:00.000Z";
const T2 = "2026-12-04T11:00:00.000Z";
const T3 = "2026-12-04T12:00:00.000Z";

describe("parseSeenMarks", () => {
	it("reads a stored map and drops anything that is not a time string", () => {
		assert.deepEqual(parseSeenMarks(JSON.stringify({ a: T1, b: 5, c: null })), { a: T1 });
	});

	it("nothing stored, broken JSON and non-objects read as no marks", () => {
		for (const raw of [null, "", "{oops", "[]", "\"x\"", "null"]) assert.deepEqual(parseSeenMarks(raw), {});
	});
});

describe("isUnread", () => {
	it("changed after its mark while not open", () => {
		assert.equal(isUnread({ id: "a", updatedAt: T2 }, { a: T1 }, null), true);
		assert.equal(isUnread({ id: "a", updatedAt: T2 }, { a: T1 }, "b"), true);
	});

	it("the open session is never unread", () => {
		assert.equal(isUnread({ id: "a", updatedAt: T2 }, { a: T1 }, "a"), false);
	});

	it("unchanged since its mark, or seen later than the change", () => {
		assert.equal(isUnread({ id: "a", updatedAt: T1 }, { a: T1 }, null), false);
		assert.equal(isUnread({ id: "a", updatedAt: T1 }, { a: T2 }, null), false);
	});

	it("a session with no mark is not unread", () => {
		assert.equal(isUnread({ id: "a", updatedAt: T2 }, {}, null), false);
	});
});

describe("markSeen", () => {
	it("sets and advances a mark", () => {
		assert.deepEqual(markSeen({}, "a", T1), { a: T1 });
		assert.deepEqual(markSeen({ a: T1 }, "a", T2), { a: T2 });
	});

	it("never moves a mark backwards — same object back", () => {
		const marks = { a: T2 };
		assert.equal(markSeen(marks, "a", T1), marks);
		assert.equal(markSeen(marks, "a", T2), marks);
	});
});

describe("reconcileSeenMarks", () => {
	it("sessions met for the first time start out read", () => {
		const marks = reconcileSeenMarks({}, [{ id: "a", updatedAt: T1 }, { id: "b", updatedAt: T2 }], null);
		assert.deepEqual(marks, { a: T1, b: T2 });
		assert.equal(isUnread({ id: "a", updatedAt: T1 }, marks, null), false);
	});

	it("the open session is seen as it now stands; the others keep their marks", () => {
		const marks = reconcileSeenMarks({ a: T1, b: T1 }, [{ id: "a", updatedAt: T2 }, { id: "b", updatedAt: T2 }], "a");
		assert.deepEqual(marks, { a: T2, b: T1 });
		assert.equal(isUnread({ id: "b", updatedAt: T2 }, marks, "a"), true);
	});

	it("a mark for a session outside the list (another project) survives", () => {
		assert.deepEqual(reconcileSeenMarks({ other: T1 }, [{ id: "a", updatedAt: T2 }], null), { other: T1, a: T2 });
	});

	it("nothing moved: the same object back", () => {
		const marks = { a: T2 };
		assert.equal(reconcileSeenMarks(marks, [{ id: "a", updatedAt: T2 }], "a"), marks);
		assert.equal(reconcileSeenMarks(marks, [{ id: "a", updatedAt: T3 }], null), marks);
	});

	it("leaving after the last change reads the session; output after leaving is unread", () => {
		// Open at T1, left at T2 (markSeen), a background turn settles at T3.
		let marks = reconcileSeenMarks({}, [{ id: "a", updatedAt: T1 }], "a");
		marks = markSeen(marks, "a", T2);
		assert.equal(isUnread({ id: "a", updatedAt: T1 }, marks, null), false);
		marks = reconcileSeenMarks(marks, [{ id: "a", updatedAt: T3 }], null);
		assert.equal(isUnread({ id: "a", updatedAt: T3 }, marks, null), true);
		// Opening it clears the dot and stays cleared after leaving again.
		marks = reconcileSeenMarks(marks, [{ id: "a", updatedAt: T3 }], "a");
		assert.equal(isUnread({ id: "a", updatedAt: T3 }, marks, null), false);
	});
});

describe("mergeSeenMarks", () => {
	it("the later time wins per session", () => {
		assert.deepEqual(mergeSeenMarks({ a: T1, b: T3 }, { a: T2, b: T1, c: T1 }), { a: T2, b: T3, c: T1 });
	});

	it("nothing to add: the same object back", () => {
		const marks = { a: T2 };
		assert.equal(mergeSeenMarks(marks, { a: T1 }), marks);
		assert.equal(mergeSeenMarks(marks, {}), marks);
	});
});

describe("dropSeenMarks", () => {
	it("removes deleted sessions and leaves the rest", () => {
		assert.deepEqual(dropSeenMarks({ a: T1, b: T2 }, ["a", "missing"]), { b: T2 });
	});

	it("nothing to remove: the same object back", () => {
		const marks = { a: T1 };
		assert.equal(dropSeenMarks(marks, ["b"]), marks);
	});
});
