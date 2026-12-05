/**
 * Comments on a figure (components/figure-comment.tsx): how the place the
 * learner clicked is said in words, since the models get no image.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FIGURE_COMMENT_LANGUAGES, figureLocationText, labelsNear, type PlacedText } from "../components/figure-comment.tsx";

const piece = (text: string, left: number, top: number, width = 8, height = 12): PlacedText => ({ text, left, top, right: left + width, bottom: top + height });

describe("figure comments", () => {
	it("are offered on the static figure languages only", () => {
		assert.deepEqual([...FIGURE_COMMENT_LANGUAGES].sort(), ["abc", "mermaid", "smiles", "tikz"]);
	});

	it("say where the click was, in percent from the top left, with the labels near it", () => {
		assert.equal(figureLocationText("tikz", 0.204, 0.7, ["D1/D2 mid", "OCL"]),
			"The `tikz` figure, clicked at about 20% from the left and 70% from the top, near the labels: \"D1/D2 mid\", \"OCL\".");
		assert.equal(figureLocationText("mermaid", -0.1, 1.3, []), "The `mermaid` figure, clicked at about 0% from the left and 100% from the top.");
	});

	it("gather TeX's label pieces on one line into one label, nearest line first", () => {
		// "D", "1", "/D", "2" written touching each other, then " mid" after a gap; "OCL" further down.
		const texts = [
			piece("D", 100, 100), piece("1", 108, 104, 5, 8), piece("/D", 113, 100, 12), piece("2", 125, 104, 5, 8), piece("mid", 140, 100, 20),
			piece("OCL", 110, 140, 24), piece("R", 400, 400),
		];
		assert.deepEqual(labelsNear(texts, 120, 106, 80), ["D1/D2 mid", "OCL"]);
	});

	it("leave out text beyond the radius and empty text", () => {
		assert.deepEqual(labelsNear([piece("far", 500, 500), piece("  ", 10, 10)], 10, 10, 50), []);
	});
});
