/**
 * The open question's attachments are its message's material (owner,
 * 2026-12-05): beside the dock (flank) and above the card (inline) the list
 * carries the question's saved message id, so its figures take comments
 * (crosshair, Ask/Fix) and its text is citable, as in the transcript.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

const { QuestionAttachmentList, questionAttachmentsSourceId } = await import("../components/question-attachments.tsx");

test("the open question's saved message is the attachments' source", () => {
	assert.equal(questionAttachmentsSourceId({ messageId: "m_42" }), "m_42");
});

test("a live c_ message, or no open question, gives no source", () => {
	assert.equal(questionAttachmentsSourceId({ messageId: "c_live" }), undefined);
	assert.equal(questionAttachmentsSourceId(null), undefined);
	assert.equal(questionAttachmentsSourceId(undefined), undefined);
});

const input = { question: "Q?", attachments: [{ text: "Given values" }] };

for (const variant of ["flank", "inline"] as const) {
	test(`the ${variant} list is marked as the question's message`, () => {
		const html = renderToStaticMarkup(<QuestionAttachmentList toolCallId="call_1" input={input} variant={variant} sourceMessageId="m_42" />);
		assert.match(html, new RegExp(`data-testid="question-attachments-${variant}"[^>]*data-source-message-id="m_42"`));
	});
}

test("without a source the list carries no message id", () => {
	const html = renderToStaticMarkup(<QuestionAttachmentList toolCallId="call_1" input={input} variant="flank" />);
	assert.doesNotMatch(html, /data-source-message-id/);
});
