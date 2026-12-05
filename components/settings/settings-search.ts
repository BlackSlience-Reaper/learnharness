/**
 * Per-setting search for the Settings dialog (owner, 2026-12-05: "like
 * Claude" — typing filters to individual settings across every section).
 * A static index: each entry names the setting as its row shows it, the
 * section (and sub-page) that holds it, and extra words people search by.
 * Clicking a result opens the section and flashes the row whose visible
 * label equals `title` (see highlightSetting).
 */

export type SearchSection = "keys" | "agent" | "appearance" | "graph" | "memory" | "keyboard" | "general";
export type SearchSubPage = "api-keys";

export interface SettingEntry {
	title: string;
	section: SearchSection;
	sub?: SearchSubPage;
	keywords?: string;
}

const SECTION_LABEL: Record<SearchSection, string> = {
	keys: "Providers", agent: "Agent", appearance: "Appearance", graph: "Graph",
	memory: "Memory", keyboard: "Keyboard", general: "General",
};

export const SETTINGS_INDEX: readonly SettingEntry[] = [
	// Providers
	{ title: "API keys", section: "keys", keywords: "key token provider openai anthropic openrouter gemini deepseek" },
	{ title: "Add a provider", section: "keys", sub: "api-keys", keywords: "api key new provider custom endpoint openai compatible" },
	{ title: "Custom endpoint", section: "keys", sub: "api-keys", keywords: "base url local ollama lm studio openai compatible" },
	{ title: "Deepgram", section: "keys", sub: "api-keys", keywords: "dictation voice speech transcription key" },
	{ title: "Language", section: "keys", sub: "api-keys", keywords: "dictation voice speech language" },
	{ title: "Tavily", section: "keys", sub: "api-keys", keywords: "web search key" },
	{ title: "Brave Search", section: "keys", sub: "api-keys", keywords: "web search key" },
	{ title: "Exa", section: "keys", sub: "api-keys", keywords: "web search key" },
	{ title: "Firecrawl", section: "keys", sub: "api-keys", keywords: "web search scrape key" },
	{ title: "Ollama", section: "keys", sub: "api-keys", keywords: "web search key" },
	{ title: "ChatGPT", section: "keys", keywords: "subscription openai account plan usage limit sign in" },
	{ title: "Claude", section: "keys", keywords: "claude code subscription anthropic cli max pro usage limit sign in" },
	{ title: "GitHub Copilot", section: "keys", keywords: "subscription copilot premium requests usage sign in" },
	{ title: "Grok", section: "keys", keywords: "xai subscription usage sign in" },
	// Agent
	{ title: "Strong", section: "agent", keywords: "model main session default" },
	{ title: "Cheap", section: "agent", keywords: "model assistants research demos grading" },
	{ title: "Vision", section: "agent", keywords: "model images pdf draw" },
	{ title: "Model catalog", section: "agent", keywords: "refresh models list" },
	{ title: "Keep cache warm", section: "agent", keywords: "prompt cache ping" },
	{ title: "Teaching assistant", section: "agent", keywords: "checker mistakes model" },
	{ title: "Concurrent worker requests", section: "agent", keywords: "parallel background concurrency" },
	{ title: "Graph tools", section: "agent", keywords: "knowledge map tutor" },
	{ title: "Quizzing", section: "agent", keywords: "multiple choice free recall questions mechanics" },
	{ title: "File access", section: "agent", keywords: "folders restrict permissions read" },
	{ title: "Search engine", section: "agent", keywords: "web search tavily brave" },
	{ title: "Compaction threshold", section: "agent", keywords: "context tokens compact summarize" },
	{ title: "Include reasoning in token estimates (OpenAI Responses only)", section: "agent", keywords: "context tokens reasoning" },
	{ title: "Tidy up idle sessions", section: "agent", keywords: "idle compaction" },
	{ title: "Idle after", section: "agent", keywords: "idle minutes" },
	{ title: "System prompts", section: "agent", keywords: "prompt instructions override" },
	// Appearance
	{ title: "Colors", section: "appearance", keywords: "theme dark light claude palette" },
	{ title: "Reading font size", section: "appearance", keywords: "text size prose font" },
	{ title: "Code ligatures", section: "appearance", keywords: "font code" },
	{ title: "Compact session list", section: "appearance", keywords: "sidebar density" },
	{ title: "Heading weight", section: "appearance", keywords: "bold font" },
	{ title: "Transcript width", section: "appearance", keywords: "chat column width" },
	{ title: "Adapt question layout", section: "appearance", keywords: "quiz figures layout" },
	// Graph
	{ title: "Extraction", section: "graph", keywords: "concepts knowledge map" },
	{ title: "Graph rendering", section: "graph", keywords: "knowledge map draw" },
	{ title: "Extraction chunk budget", section: "graph", keywords: "tokens" },
	// Memory
	{ title: "Memory", section: "memory", keywords: "profile learned about you" },
	{ title: "Keep it updated", section: "memory", keywords: "auto update memory" },
	{ title: "Update chunk budget", section: "memory", keywords: "tokens memory" },
	{ title: "Capacity", section: "memory", keywords: "memory size" },
	{ title: "Topics", section: "memory", keywords: "memory subjects" },
	// Keyboard / General
	{ title: "Keyboard", section: "keyboard", keywords: "shortcuts hotkeys bindings keys" },
	{ title: "Automatic updates", section: "general", keywords: "update version auto" },
];

export function sectionLabel(entry: SettingEntry): string {
	return entry.sub === "api-keys" ? `${SECTION_LABEL[entry.section]} › API keys` : SECTION_LABEL[entry.section];
}

/** Every query word must appear in the title, keywords or section name; title hits rank first. */
export function searchSettings(query: string): SettingEntry[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [];
	const scored: { entry: SettingEntry; score: number }[] = [];
	for (const entry of SETTINGS_INDEX) {
		const title = entry.title.toLowerCase();
		const haystack = `${title} ${entry.keywords ?? ""} ${sectionLabel(entry).toLowerCase()}`;
		if (!words.every((word) => haystack.includes(word))) continue;
		const score = title.startsWith(words[0] ?? "") ? 0 : words.every((word) => title.includes(word)) ? 1 : 2;
		scored.push({ entry, score });
	}
	return scored.sort((a, b) => a.score - b.score).map(({ entry }) => entry);
}

/** Scroll to and flash the row showing `title`. Sections load their data
 *  asynchronously, so keep looking for up to ~2s. */
export function highlightSetting(root: HTMLElement | null, title: string): () => void {
	let tries = 0, timer: ReturnType<typeof setTimeout> | undefined;
	const find = () => {
		if (!root) return;
		const label = Array.from(root.querySelectorAll<HTMLElement>("span, p, h2, h3, label, button"))
			.find((el) => el.childElementCount === 0 && el.textContent?.trim() === title);
		if (!label) {
			if (++tries < 20) timer = setTimeout(find, 100);
			return;
		}
		const row = label.closest<HTMLElement>("[data-setting-row], [data-testid]") ?? label;
		row.scrollIntoView({ block: "center", behavior: "smooth" });
		row.classList.remove("settings-flash");
		void row.offsetWidth;
		row.classList.add("settings-flash");
		timer = setTimeout(() => row.classList.remove("settings-flash"), 1600);
	};
	timer = setTimeout(find, 0);
	return () => clearTimeout(timer);
}
