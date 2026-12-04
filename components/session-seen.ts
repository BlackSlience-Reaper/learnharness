/**
 * Read marks for the sidebar's unread dot: per device (localStorage), one
 * time per session — the newest `updatedAt` this device has seen it at. A
 * session is unread when it changed after its mark while it was not the
 * open one. Pure functions; the sidebar owns the storage and the state.
 */

export const SESSION_SEEN_KEY = "lh:session-seen";

/** Session id → the ISO time it was last seen at. */
export type SeenMarks = Readonly<Record<string, string>>;

type SeenChat = { id: string; updatedAt: string };

/** The stored marks; anything unreadable reads as none. */
export function parseSeenMarks(raw: string | null): SeenMarks {
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
		const marks: Record<string, string> = {};
		for (const [id, at] of Object.entries(parsed)) if (typeof at === "string") marks[id] = at;
		return marks;
	} catch {
		return {};
	}
}

/** Changed since it was last seen, and not the open session. A session with
 *  no mark yet is not unread: first sight reads as read. */
export function isUnread(chat: SeenChat, marks: SeenMarks, openId: string | null): boolean {
	const mark = marks[chat.id];
	return chat.id !== openId && mark !== undefined && chat.updatedAt > mark;
}

/** Mark one session seen at `at`; a mark never moves backwards. */
export function markSeen(marks: SeenMarks, id: string, at: string): SeenMarks {
	const mark = marks[id];
	return mark !== undefined && mark >= at ? marks : { ...marks, [id]: at };
}

/** A fresh list: sessions met for the first time start out read, and the
 *  open session is seen as it now stands. Returns `marks` itself when
 *  nothing moved. */
export function reconcileSeenMarks(marks: SeenMarks, chats: readonly SeenChat[], openId: string | null): SeenMarks {
	let next = marks;
	for (const chat of chats) {
		if (next[chat.id] === undefined || chat.id === openId) next = markSeen(next, chat.id, chat.updatedAt);
	}
	return next;
}

/** Two windows' marks: the later time wins per session. Returns `a` itself
 *  when `b` adds nothing. */
export function mergeSeenMarks(a: SeenMarks, b: SeenMarks): SeenMarks {
	let next = a;
	for (const [id, at] of Object.entries(b)) next = markSeen(next, id, at);
	return next;
}

/** Deleted sessions leave the marks. */
export function dropSeenMarks(marks: SeenMarks, ids: readonly string[]): SeenMarks {
	if (!ids.some((id) => marks[id] !== undefined)) return marks;
	const next = { ...marks };
	for (const id of ids) delete next[id];
	return next;
}
