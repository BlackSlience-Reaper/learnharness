/** The thinking template (owner, 2026-12-05): a question may hand the
 * learner a format to fill — "令 a = 0 V，则 b = ___ V；…" — and the card
 * shows it as a fill-in form instead of his thinking field (his answer
 * field on a free-text question): the template as formatted text, math
 * rendered, each blank a box he types into. A blank is any run of three or
 * more underscores. Pure, so the dock and the tests share it. */
import { readContentSpans } from "./content-reader.ts";

/** A blank: a run of 3+ underscores. */
const BLANK = /_{3,}/g;

/** The call-boundary rule (owner, 2026-12-05): a fill-in format written
 * into `details` leaves the learner retyping it, so a question whose
 * details carry a ___ blank and no thinkingTemplate goes back to the
 * teacher. Call time only — the display parse never runs it, so old
 * records with blanks in details still render. */
export function thinkingTemplateProblems(input: { details?: string; thinkingTemplate?: string }): string[] {
	if ((input.thinkingTemplate ?? "").trim() || !/_{3,}/.test(input.details ?? "")) return [];
	return [
		"details contains a fill-in blank (___) — a fill-in format for his thinking goes in thinkingTemplate " +
			"(he sees it as fixed text and types only into its ___ boxes), not in details. Move it there and send the question again.",
	];
}

// ─── LaTeX → plain text ──────────────────────────────────────────────────────

const SYMBOLS: Record<string, string> = {
	alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η",
	theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π",
	varpi: "ϖ", rho: "ρ", varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "φ",
	varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
	Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ",
	Phi: "Φ", Psi: "Ψ", Omega: "Ω",
	times: "×", cdot: "·", pm: "±", mp: "∓", div: "÷", ast: "∗", star: "⋆",
	le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼",
	simeq: "≃", cong: "≅", propto: "∝", ll: "≪", gg: "≫",
	to: "→", rightarrow: "→", leftarrow: "←", gets: "←", Rightarrow: "⇒", Leftarrow: "⇐",
	leftrightarrow: "↔", Leftrightarrow: "⇔", implies: "⇒", iff: "⇔", uparrow: "↑", downarrow: "↓",
	infty: "∞", circ: "∘", degree: "°", partial: "∂", nabla: "∇", sum: "∑", prod: "∏", int: "∫",
	oint: "∮", angle: "∠", triangle: "△", perp: "⊥", parallel: "∥", cdots: "⋯", ldots: "…", dots: "…",
	vdots: "⋮", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", cup: "∪", cap: "∩",
	emptyset: "∅", forall: "∀", exists: "∃", neg: "¬", land: "∧", lor: "∨", prime: "′", hbar: "ħ",
	ell: "ℓ", therefore: "∴", because: "∵", langle: "⟨", rangle: "⟩", lvert: "|", rvert: "|",
	vert: "|", mid: "|", Vert: "‖", backslash: "\\", percent: "%",
};

/** Commands whose one braced argument is the text itself. */
const TEXT_COMMANDS = new Set(["text", "textrm", "textnormal", "mbox", "textup", "textbf", "textit", "textsf", "texttt"]);
/** Font commands: the argument, converted. */
const FONT_COMMANDS = new Set([
	"mathrm", "mathbf", "mathit", "mathsf", "mathtt", "mathcal", "mathbb", "mathscr", "mathfrak",
	"boldsymbol", "bm", "operatorname", "displaystyle", "textstyle", "underline", "overrightarrow", "mathring",
]);
/** Function names that render as their own name. */
const FUNCTIONS = new Set([
	"sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
	"ln", "log", "lg", "exp", "lim", "max", "min", "sup", "inf", "det", "deg", "gcd", "arg", "dim",
]);
/** Sizing and delimiter prefixes: drop the command, keep its delimiter. */
const SIZING = new Set(["left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "biggl", "biggr", "Biggl", "Biggr", "middle"]);
const ACCENTS: Record<string, string> = { vec: "⃗", hat: "̂", bar: "̄", overline: "̅", dot: "̇", ddot: "̈", tilde: "̃", widehat: "̂", widetilde: "̃" };
const SPACES: Record<string, string> = { ",": " ", ";": " ", ":": " ", ">": " ", " ": " ", "!": "", quad: " ", qquad: " ", enspace: " ", thinspace: " ", medspace: " ", thickspace: " " };

const SUBSCRIPT: Record<string, string> = {
	"0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
	"+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎",
	a: "ₐ", e: "ₑ", h: "ₕ", i: "ᵢ", j: "ⱼ", k: "ₖ", l: "ₗ", m: "ₘ", n: "ₙ", o: "ₒ", p: "ₚ", r: "ᵣ",
	s: "ₛ", t: "ₜ", u: "ᵤ", v: "ᵥ", x: "ₓ",
};
const SUPERSCRIPT: Record<string, string> = {
	"0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
	"+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
	a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ", i: "ⁱ", j: "ʲ", k: "ᵏ", l: "ˡ",
	m: "ᵐ", n: "ⁿ", o: "ᵒ", p: "ᵖ", r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ", x: "ˣ", y: "ʸ",
	z: "ᶻ", "∘": "°", "′": "′", "*": "*",
};

type Read = { body: string; end: number };

/** The braced group opening at `i` (src[i] === "{"): its body and the
 * index after its closing brace. Unbalanced: the rest of the source. */
function group(src: string, i: number): Read {
	let depth = 0;
	for (let j = i; j < src.length; j++) {
		const c = src[j];
		if (c === "\\") { j++; continue; }
		if (c === "{") depth++;
		else if (c === "}" && --depth === 0) return { body: src.slice(i + 1, j), end: j + 1 };
	}
	return { body: src.slice(i + 1), end: src.length };
}

/** One argument at `i`: a braced group, a command, or one character. */
function argument(src: string, i: number): Read {
	while (src[i] === " ") i++;
	if (i >= src.length) return { body: "", end: i };
	if (src[i] === "{") return group(src, i);
	if (src[i] === "\\") {
		const name = /^\\([A-Za-z]+|.)/.exec(src.slice(i))?.[0] ?? "\\";
		return { body: name, end: i + name.length };
	}
	const char = String.fromCodePoint(src.codePointAt(i)!);
	return { body: char, end: i + char.length };
}

/** The optional [..] argument at `i`, if any. */
function optional(src: string, i: number): Read | null {
	let j = i;
	while (src[j] === " ") j++;
	if (src[j] !== "[") return null;
	const close = src.indexOf("]", j);
	return close < 0 ? null : { body: src.slice(j + 1, close), end: close + 1 };
}

const plainWord = (s: string) => /^[\p{L}\p{N}.′]+$/u.test(s) || [...s].length <= 1;
const wrap = (s: string) => (plainWord(s) ? s : `(${s})`);

function script(text: string, map: Record<string, string>, mark: string): string {
	const chars = [...text];
	if (chars.length > 0 && chars.every(c => map[c] !== undefined)) return chars.map(c => map[c]).join("");
	if (text === "") return "";
	return mark + (/^[\p{L}\p{N}]+$/u.test(text) ? text : `(${text})`);
}

/** Convert one math body to plain text. */
function convert(src: string): string {
	let out = "";
	let i = 0;
	while (i < src.length) {
		const c = src[i]!;
		if (c === "\\") {
			const { text, end } = command(src, i);
			out += text;
			i = end;
		} else if (c === "{") {
			const g = group(src, i);
			out += convert(g.body);
			i = g.end;
		} else if (c === "}") {
			i++;
		} else if (c === "_" || c === "^") {
			const a = argument(src, i + 1);
			out += script(convert(a.body), c === "_" ? SUBSCRIPT : SUPERSCRIPT, c);
			i = a.end;
		} else if (c === "~") {
			out += " ";
			i++;
		} else {
			out += c;
			i++;
		}
	}
	return out;
}

/** The command at `i` (src[i] === "\\"): its text and where it ends. */
function command(src: string, i: number): { text: string; end: number } {
	const word = /^[A-Za-z]+/.exec(src.slice(i + 1))?.[0];
	const name = word ?? src[i + 1] ?? "";
	let end = i + 1 + name.length;
	if (name === "") return { text: "\\", end };
	if (!word) {
		if (name === "\\") return { text: " ", end };
		if (SPACES[name] !== undefined) return { text: SPACES[name], end };
		return { text: name, end }; // \% \$ \{ \} \_ \& \#
	}
	if (SPACES[name] !== undefined) {
		// "\quad d": the space after a spacing word only ends the command.
		while (src[end] === " ") end++;
		return { text: SPACES[name], end };
	}
	if (SYMBOLS[name] !== undefined) return { text: SYMBOLS[name], end };
	if (FUNCTIONS.has(name)) return { text: name, end };
	if (SIZING.has(name)) {
		// \left. and \right. are invisible delimiters.
		if (src[end] === ".") end++;
		return { text: "", end };
	}
	if (TEXT_COMMANDS.has(name)) {
		const a = argument(src, end);
		return { text: a.body.replace(/\\([%$&#_{}])/g, "$1"), end: a.end };
	}
	if (FONT_COMMANDS.has(name)) {
		const a = argument(src, end);
		return { text: convert(a.body), end: a.end };
	}
	if (ACCENTS[name] !== undefined) {
		const a = argument(src, end);
		const body = convert(a.body);
		return { text: [...body].length === 1 ? body + ACCENTS[name] : body, end: a.end };
	}
	if (name === "frac" || name === "dfrac" || name === "tfrac") {
		const top = argument(src, end);
		const bottom = argument(src, top.end);
		return { text: `${wrap(convert(top.body))}/${wrap(convert(bottom.body))}`, end: bottom.end };
	}
	if (name === "sqrt") {
		const index = optional(src, end);
		const a = argument(src, index ? index.end : end);
		const root = index ? script(convert(index.body), SUPERSCRIPT, "") : "";
		return { text: `${root}√${wrap(convert(a.body))}`, end: a.end };
	}
	return { text: "\\" + name, end }; // unknown: stays raw
}

/** The template as the field shows it: math converted to plain text,
 * prose and code untouched. */
export function templatePlainText(template: string): string {
	return readContentSpans(template).map(span => (span.kind === "math" ? convert(span.body) : span.raw)).join("");
}

// ─── the fill-in form ────────────────────────────────────────────────────────

/** One piece of a template as the card's fill-in form draws it (owner,
 * 2026-12-05: the template is read-only formatted text, each blank a box
 * to type in). A blank inside a formula splits the formula around it. */
export type TemplatePiece =
	| { kind: "text"; text: string }
	| { kind: "code"; text: string }
	| { kind: "math"; tex: string; display: boolean }
	| { kind: "blank"; index: number };

/** The template's pieces, in order; blanks numbered from 0. */
export function templatePieces(template: string): TemplatePiece[] {
	const pieces: TemplatePiece[] = [];
	let index = 0;
	const split = (body: string, push: (part: string) => void) => {
		let last = 0;
		for (const m of body.matchAll(BLANK)) {
			if (m.index! > last) push(body.slice(last, m.index));
			pieces.push({ kind: "blank", index: index++ });
			last = m.index! + m[0].length;
		}
		if (last < body.length) push(body.slice(last));
	};
	for (const span of readContentSpans(template)) {
		if (span.kind === "code") pieces.push({ kind: "code", text: span.raw.replace(/^`+|`+$/g, "") });
		else if (span.kind === "math") split(span.body, (tex) => { if (tex.trim()) pieces.push({ kind: "math", tex, display: span.display }); });
		else split(span.raw, (text) => pieces.push({ kind: "text", text }));
	}
	return pieces;
}

/** How many blanks the form has. */
export function templateBlankCount(template: string): number {
	return templatePieces(template).filter((piece) => piece.kind === "blank").length;
}

/** The template's source with the learner's values in its blanks (an
 * empty box stays ___); "" while every box is empty. What is sent, and
 * what the draft keeps. */
export function fillTemplate(template: string, values: readonly string[]): string {
	if (!values.some((value) => value.trim())) return "";
	let index = 0;
	const fill = (body: string) => body.replace(BLANK, (blank) => {
		const value = (values[index++] ?? "").trim();
		return value || blank;
	});
	return readContentSpans(template).map((span) =>
		span.kind === "code" ? span.raw : span.kind === "math" ? span.open + fill(span.body) + span.close : fill(span.raw)).join("");
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The box values back from a filled template (a restored draft); null when
 * the text is not this template filled in. */
export function readTemplateValues(template: string, filled: string): string[] | null {
	const count = templateBlankCount(template);
	if (!filled.trim()) return Array.from({ length: count }, () => "");
	// A private-use character no learner types: where each box was.
	const marker = "\uE000";
	const skeleton = fillTemplate(template, Array.from({ length: count }, () => marker));
	if (!skeleton) return null;
	const pattern = new RegExp(`^${skeleton.split(marker).map(escapeRegExp).join("([\\s\\S]*?)")}$`);
	const match = pattern.exec(filled);
	if (!match) return null;
	return match.slice(1).map((value) => (/^_{3,}$/.test(value) ? "" : value));
}

/** One formula as plain text: the fallback when a piece of a split formula
 * does not render on its own. */
export function mathPlainText(tex: string): string {
	return convert(tex);
}

// ─── blanks in rendered question text ────────────────────────────────────────

/** CJK characters count as non-letters beside a blank ("接 ___（" and
 * "接___（" are both blanks): emphasis inside CJK runs is not authored. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const wordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c) && !CJK.test(c);

/** Display-only: a run of 3+ underscores that touches no letter or digit is
 * a fill-in blank, not Markdown emphasis — escape it so it renders as ___.
 * Math and code are untouched; so is ___bold italic___. */
export function escapeStandaloneBlanks(markdown: string): string {
	if (!markdown.includes("___")) return markdown;
	return readContentSpans(markdown).map(span => {
		if (span.kind !== "prose") return span.raw;
		return span.raw.replace(BLANK, (run, offset: number, whole: string) => {
			const before = whole[offset - 1];
			if (before === "\\") return run;
			const after = whole[offset + run.length];
			return wordChar(before) || wordChar(after) ? run : "\\_".repeat(run.length);
		});
	}).join("");
}
