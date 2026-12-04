/**
 * Fitting a question's flank figures (components/question-attachments.tsx
 * fitFlankFigures): a figure beside the question is shown whole. The band
 * around the dock grows to the height the list reports; when the band has
 * reached its cap and the list is still taller than its box, the figures are
 * scaled down by what is missing. linkedom lays nothing out, so the geometry
 * is scripted: a figure's height follows the width the fit sets on it.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement });

const { fitFlankFigures } = await import("../components/question-attachments.tsx");

type Size = { width: number; height: number };

/** A flank list `boxHeight` tall holding `figures` (at their natural sizes) and `textHeight` of text. */
function flank(html: string, natural: Record<string, Size>, textHeight: number, boxHeight: number) {
	const list = document.createElement("div");
	list.innerHTML = html;
	document.body.append(list);
	const figures = Object.entries(natural).map(([id, size]) => ({ el: list.querySelector<HTMLElement>(`#${id}`)!, size }));
	const sizeOf = ({ el, size }: (typeof figures)[number]): Size => {
		const set = Number.parseFloat(el.style.width);
		return Number.isFinite(set) ? { width: set, height: size.height * set / size.width } : size;
	};
	for (const figure of figures) figure.el.getBoundingClientRect = () => ({ ...sizeOf(figure), x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) }) as DOMRect;
	const content = () => textHeight + figures.reduce((sum, figure) => sum + sizeOf(figure).height, 0);
	Object.defineProperty(list, "scrollHeight", { get: () => Math.ceil(content()) });
	Object.defineProperty(list, "clientHeight", { configurable: true, get: () => Math.min(Math.ceil(content()), boxHeight) });
	return { list, content, width: (id: string) => list.querySelector<HTMLElement>(`#${id}`)!.style.width, cleanup: () => list.remove() };
}

test("a list that fits is left alone and reports its height", () => {
	const f = flank('<figure><img id="a"></figure>', { a: { width: 600, height: 400 } }, 20, 500);
	assert.equal(fitFlankFigures(f.list), 420);
	assert.equal(f.width("a"), "");
	assert.equal(f.list.querySelector("#a")!.hasAttribute("data-flank-fit"), false);
	f.cleanup();
});

test("a figure taller than the box is scaled down until the list fits, and the natural height is still reported", () => {
	const f = flank('<div><svg id="a"></svg></div>', { a: { width: 600, height: 400 } }, 24, 324);
	assert.equal(fitFlankFigures(f.list), 424, "the height it needs unscaled: what the band grows to");
	// 100 px are missing: the figure gives them up (and one spare pixel).
	assert.equal(Number.parseFloat(f.width("a")), 600 * 299 / 400);
	assert.ok(f.content() <= 324 && f.content() > 322, `fits without a scrollbar (${f.content()})`);
	assert.equal(f.list.querySelector("#a")!.hasAttribute("data-flank-fit"), true);
	f.cleanup();
});

test("several figures shrink by the same factor; text keeps its size", () => {
	const f = flank('<p>given</p><img id="a"><p>and</p><svg id="b"></svg>', { a: { width: 400, height: 300 }, b: { width: 200, height: 100 } }, 60, 260);
	assert.equal(fitFlankFigures(f.list), 460);
	const factor = Number.parseFloat(f.width("a")) / 400;
	assert.ok(Math.abs(Number.parseFloat(f.width("b")) / 200 - factor) < 1e-9);
	assert.ok(Math.abs(factor - 199 / 400) < 1e-9);
	assert.ok(f.content() <= 260);
	f.cleanup();
});

test("fitting again starts from the natural sizes: more room undoes the scaling, less room scales further", () => {
	let box = 324;
	const f = flank('<img id="a">', { a: { width: 600, height: 400 } }, 24, 0);
	Object.defineProperty(f.list, "clientHeight", { get: () => Math.min(Math.ceil(f.content()), box) });
	fitFlankFigures(f.list);
	const first = f.width("a");
	assert.equal(fitFlankFigures(f.list), 424, "the report does not depend on an earlier fit");
	assert.equal(f.width("a"), first, "and fitting twice changes nothing");
	box = 224;
	fitFlankFigures(f.list);
	assert.equal(Number.parseFloat(f.width("a")), 600 * 199 / 400);
	box = 600;
	assert.equal(fitFlankFigures(f.list), 424);
	assert.equal(f.width("a"), "", "room for the whole figure: back to its own size");
	assert.equal(f.list.querySelector("#a")!.hasAttribute("data-flank-fit"), false);
	f.cleanup();
});

test("text that does not fit on its own still scrolls: the figures are not shrunk to nothing", () => {
	const f = flank('<p>a long passage</p><img id="a">', { a: { width: 300, height: 120 } }, 500, 400);
	assert.equal(fitFlankFigures(f.list), 620);
	assert.equal(f.width("a"), "");
	f.cleanup();
});

test("only figures are scaled: not icons, not the pieces of a typeset formula, not an svg inside a figure", () => {
	const f = flank(
		'<button><svg id="icon"></svg></button><span class="katex"><svg id="brace"></svg></span><svg id="diagram"><svg id="inner"></svg></svg>',
		{ icon: { width: 16, height: 16 }, brace: { width: 300, height: 60 }, diagram: { width: 500, height: 400 }, inner: { width: 100, height: 100 } },
		0, 300,
	);
	fitFlankFigures(f.list);
	assert.equal(f.width("icon"), "");
	assert.equal(f.width("brace"), "");
	assert.equal(f.width("inner"), "");
	assert.notEqual(f.width("diagram"), "");
	f.cleanup();
});

test("a width the figure already had is not touched once the list fits", () => {
	const f = flank('<svg id="a" style="width: 320px"></svg>', { a: { width: 320, height: 200 } }, 0, 400);
	fitFlankFigures(f.list);
	assert.equal(f.width("a"), "320px", "only widths the fit set are taken back");
	f.cleanup();
});
