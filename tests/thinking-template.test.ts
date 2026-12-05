import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	escapeStandaloneBlanks, fillTemplate, mathPlainText, readTemplateValues, templateBlankCount, templatePieces, templatePlainText, thinkingTemplateProblems,
} from "../src/core/thinking-template.ts";
import { askInputSchema, explainInputBase, quizInputBase } from "../src/core/question-core.ts";
import { parseAskInput, parseExplainInput, parseQuizInput } from "../src/core/tool-parts.ts";
import { askUserQuestionTool, probeExplainTool, probeQuizTool } from "../src/agent/tools.ts";

const SCREENSHOT_TEMPLATE =
	"令 $a=0\\,\\text{V}$，则 $b=$ ___ V；导通的是 ___ 和 ___；$P=$ ___ V，$N=$ ___ V；$D_1$ 阳极接 ___（___ V），阴极接 ___（___ V）。";

describe("templatePlainText (LaTeX → plain text)", () => {
	it("converts the screenshot's template", () => {
		assert.equal(
			templatePlainText(SCREENSHOT_TEMPLATE),
			"令 a=0 V，则 b= ___ V；导通的是 ___ 和 ___；P= ___ V，N= ___ V；D₁ 阳极接 ___（___ V），阴极接 ___（___ V）。",
		);
	});

	it("drops delimiters, keeps prose untouched", () => {
		assert.equal(templatePlainText("x = $$y$$ and \\(z\\)"), "x = y and z");
		assert.equal(templatePlainText("no math ___ here"), "no math ___ here");
	});

	it("text and font commands give their argument", () => {
		assert.equal(templatePlainText("$\\mathrm{kg}\\cdot\\mathbf{v}$"), "kg·v");
		assert.equal(templatePlainText("$5\\ \\text{m/s}$"), "5 m/s");
	});

	it("spacing commands become spaces (\\! none)", () => {
		assert.equal(templatePlainText("$a\\,b\\;c\\quad d\\!e$"), "a b c de");
	});

	it("scripts use Unicode when every character has a form", () => {
		assert.equal(templatePlainText("$U_2 = x^2 + y^{-1}$"), "U₂ = x² + y⁻¹");
		assert.equal(templatePlainText("$U_{AB}$"), "U_AB");
		assert.equal(templatePlainText("$I_{C1}$"), "I_C1");
		assert.equal(templatePlainText("$x_{a+B}$"), "x_(a+B)");
		assert.equal(templatePlainText("$90^\\circ$"), "90°");
	});

	it("fractions and roots", () => {
		assert.equal(templatePlainText("$\\frac{1}{2}$"), "1/2");
		assert.equal(templatePlainText("$\\dfrac{a+b}{c}$"), "(a+b)/c");
		assert.equal(templatePlainText("$\\sqrt{2}U$"), "√2U");
		assert.equal(templatePlainText("$\\sqrt[3]{x+1}$"), "³√(x+1)");
	});

	it("Greek and common symbols", () => {
		assert.equal(templatePlainText("$\\Omega \\times \\pm \\le \\ge \\ne \\approx \\to \\infty \\alpha$"), "Ω × ± ≤ ≥ ≠ ≈ → ∞ α");
		assert.equal(templatePlainText("$\\sin\\theta$"), "sinθ");
	});

	it("sizing commands vanish, their delimiters stay; braces drop", () => {
		assert.equal(templatePlainText("$\\left(\\frac{a}{b}\\right)$"), "(a/b)");
		assert.equal(templatePlainText("$\\left. x \\right|$"), " x |");
		assert.equal(templatePlainText("${ab}$"), "ab");
	});

	it("escaped characters and unknown commands", () => {
		assert.equal(templatePlainText("$50\\%$"), "50%");
		assert.equal(templatePlainText("$\\foo{x}$"), "\\foox");
	});

	it("accents on one character", () => {
		assert.equal(templatePlainText("$\\vec{F}$"), "F⃗");
		assert.equal(templatePlainText("$\\bar{x}$"), "x̄");
	});
});

describe("the fill-in form", () => {
	const template = "令 $a=0\\,\\text{V}$，则 $b=$ ___ V\n$R \\le ___ \\div ___$ = _____ Ω";

	it("splits the template into text, math and numbered blanks; a blank inside a formula splits it", () => {
		assert.deepEqual(templatePieces(template), [
			{ kind: "text", text: "令 " },
			{ kind: "math", tex: "a=0\\,\\text{V}", display: false },
			{ kind: "text", text: "，则 " },
			{ kind: "math", tex: "b=", display: false },
			{ kind: "text", text: " " },
			{ kind: "blank", index: 0 },
			{ kind: "text", text: " V\n" },
			{ kind: "math", tex: "R \\le ", display: false },
			{ kind: "blank", index: 1 },
			{ kind: "math", tex: " \\div ", display: false },
			{ kind: "blank", index: 2 },
			{ kind: "text", text: " = " },
			{ kind: "blank", index: 3 },
			{ kind: "text", text: " Ω" },
		]);
		assert.equal(templateBlankCount(template), 4);
		assert.equal(templateBlankCount("no blank here, a__b"), 0);
		assert.deepEqual(templatePieces("see `x___y` then ___"), [
			{ kind: "text", text: "see " }, { kind: "code", text: "x___y" }, { kind: "text", text: " then " }, { kind: "blank", index: 0 },
		]);
	});

	it("fills the template's source; an empty box stays ___; nothing filled is empty", () => {
		assert.equal(fillTemplate(template, ["20", "9", "", " 5 "]), "令 $a=0\\,\\text{V}$，则 $b=$ 20 V\n$R \\le 9 \\div ___$ = 5 Ω");
		assert.equal(fillTemplate(template, ["", " ", "", ""]), "");
		assert.equal(fillTemplate(template, []), "");
	});

	it("reads the box values back from a filled template (a restored draft)", () => {
		const values = ["20", "9", "", "5"];
		assert.deepEqual(readTemplateValues(template, fillTemplate(template, values)), values);
		assert.deepEqual(readTemplateValues(template, ""), ["", "", "", ""]);
		assert.equal(readTemplateValues(template, "my own words"), null, "the old plain field's text");
		assert.deepEqual(readTemplateValues("a (___) b", "a (x.y*) b"), ["x.y*"], "regex characters in values and template");
	});

	it("a formula piece that cannot render alone falls back to plain text", () => {
		assert.equal(mathPlainText("U_2 \\le "), "U₂ ≤ ");
	});
});

describe("escapeStandaloneBlanks (details rendering)", () => {
	it("escapes blanks beside spaces and CJK punctuation", () => {
		assert.equal(escapeStandaloneBlanks("导通的是 ___ 和 ___；"), "导通的是 \\_\\_\\_ 和 \\_\\_\\_；");
		assert.equal(escapeStandaloneBlanks("阳极接 ___（___ V）"), "阳极接 \\_\\_\\_（\\_\\_\\_ V）");
	});

	it("CJK letters count as non-letters", () => {
		assert.equal(escapeStandaloneBlanks("接___（"), "接\\_\\_\\_（");
	});

	it("leaves emphasis, words, math and code alone", () => {
		assert.equal(escapeStandaloneBlanks("___bold italic___"), "___bold italic___");
		assert.equal(escapeStandaloneBlanks("snake___case"), "snake___case");
		assert.equal(escapeStandaloneBlanks("$a___b$ and `___`"), "$a___b$ and `___`");
		assert.equal(escapeStandaloneBlanks("already \\___ escaped"), "already \\___ escaped");
	});

	it("no blanks: unchanged", () => {
		assert.equal(escapeStandaloneBlanks("plain *text*"), "plain *text*");
	});
});

describe("thinkingTemplate on the question tools", () => {
	it("every question schema carries it, right after details", () => {
		for (const schema of [quizInputBase, explainInputBase, askInputSchema]) {
			const keys = Object.keys(schema.properties);
			assert.equal(keys[keys.indexOf("details") + 1], "thinkingTemplate");
		}
	});

	it("the display parses keep it", () => {
		const thinkingTemplate = "b = ___ V";
		assert.equal(parseQuizInput({
			question: "Q", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }],
			explanation: "e", correctAnswer: "a", thinkingTemplate,
		})?.thinkingTemplate, thinkingTemplate);
		assert.equal(parseExplainInput({ question: "Q", correctAnswer: "c", format: "numeric", finalAnswer: "5 V", thinkingTemplate })?.thinkingTemplate, thinkingTemplate);
		assert.equal(parseAskInput({ question: "Q", thinkingTemplate })?.thinkingTemplate, thinkingTemplate);
	});
});

describe("details with a blank and no thinkingTemplate go back to the teacher", () => {
	it("thinkingTemplateProblems", () => {
		assert.equal(thinkingTemplateProblems({ details: "思考栏请写：9 V = ___ × U2" }).length, 1);
		assert.match(thinkingTemplateProblems({ details: "a ___ b" })[0]!, /thinkingTemplate/);
		assert.deepEqual(thinkingTemplateProblems({ details: "a ___ b", thinkingTemplate: "x = ___" }), []);
		assert.deepEqual(thinkingTemplateProblems({ details: "plain context" }), []);
		assert.deepEqual(thinkingTemplateProblems({}), []);
		assert.deepEqual(thinkingTemplateProblems({ details: "a__b" }), []);
	});

	it("probe, recall and ask_user_question reject at call time", async () => {
		const details = "思考栏请写：9 V = ___ × U2";
		const quiz = { question: "Q", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }], explanation: "e", correctAnswer: "a" };
		const calls: [{ execute: (id: string, input: never) => Promise<unknown> }, Record<string, unknown>][] = [
			[probeQuizTool, quiz],
			[probeExplainTool, { question: "Q", correctAnswer: "c" }],
			[askUserQuestionTool, { question: "Q" }],
		];
		for (const [tool, input] of calls) {
			const rejected = (await tool.execute("tc", { ...input, details } as never)) as { isError?: boolean };
			assert.equal(rejected.isError, true);
			const moved = (await tool.execute("tc", { ...input, details: "context", thinkingTemplate: "9 V = ___ × U2" } as never)) as { isError?: boolean };
			assert.notEqual(moved.isError, true);
		}
	});

	it("the display parse still accepts old records with blanks in details", () => {
		assert.ok(parseAskInput({ question: "Q", details: "a ___ b" }));
	});
});
