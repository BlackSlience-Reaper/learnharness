import type { Element, Root, RootContent, ElementContent } from "hast";
import { refLabelOfHref } from "@/src/core/transcript-refs";

/**
 * Reference links in the teacher's transcript text (core/transcript-refs.ts):
 * a link whose href is `#demo-2` (or figure-/image-/question-N) becomes an
 * `lh-ref` element carrying the label, which the transcript renders as a
 * chip. Every other link is left alone, so Streamdown's own link handling
 * (link safety, incomplete links) still applies to them.
 *
 * Runs in Streamdown's rehype list after sanitize/harden (which keep
 * same-page hash links), so the custom element is never stripped.
 */
export const REF_TAG = "lh-ref";
export const REF_LABEL_PROP = "dataLhRef";

function visit(node: Root | Element): void {
	for (const child of node.children as Array<RootContent | ElementContent>) {
		if (child.type !== "element") continue;
		if (child.tagName === "a") {
			const label = refLabelOfHref(child.properties?.href);
			if (label) {
				child.tagName = REF_TAG;
				child.properties = { [REF_LABEL_PROP]: label };
				continue;
			}
		}
		visit(child);
	}
}

export function rehypeTranscriptRefs() {
	return (tree: Root) => visit(tree);
}
