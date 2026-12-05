import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { ProvidersSection } from "../components/settings/providers-section.tsx";
import { ChatGPTUIProvider } from "../components/settings/chatgpt-connection.tsx";
import { NativeSubscriptionUIProvider, emptySubscriptionStatus } from "../components/settings/subscription-connections.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { installModalDom } from "./modal-dom.ts";
import type { ChatGPTControlBridge, ChatGPTStatus } from "../src/core/index.ts";
import type { NativeSubscriptionControlBridge, NativeSubscriptionProviderId, NativeSubscriptionStatus } from "../src/core/contracts/subscriptions.ts";

/** Settings › Providers (2026-12-05 redesign): an "API keys" row that opens its
 * own sub-page, then one Subscriptions list with ChatGPT, Claude (Claude Code),
 * GitHub Copilot and Grok. */
const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true, localStorage: { getItem: () => null, setItem() {} } });
installModalDom(dom);
const originalFetch = globalThis.fetch;
let root: Root | undefined, host: HTMLDivElement | undefined;
const chatgpt: ChatGPTStatus = { available: true, pending: false, allowBackgroundUse: true, activeId: null, accounts: [], error: null };
function fixture({ keys = [] as { id: string; present: boolean }[], claudeCode = false, connected = [] as NativeSubscriptionProviderId[] } = {}) {
	const calls: string[] = [];
	let on = claudeCode;
	globalThis.fetch = (async (url, init) => {
		calls.push(`${init?.method ?? "GET"} ${url}`);
		if (url === "/api/keys") return Response.json({ providers: [], keys: keys.map((k) => ({ ...k, info: null, masked: k.present ? "…abcd" : null, source: k.present ? "file" : null, shadowedByEnv: false })) });
		if (url === "/api/settings") return Response.json({ settings: { version: 1, claudeCode: { enabled: on } } });
		if (url === "/api/settings/claudeCode") { on = JSON.parse(String(init?.body)).enabled; return Response.json({ settings: { version: 1, claudeCode: { enabled: on } } }); }
		if (url === "/api/claude-code") return Response.json({ state: "not-found", version: null, minimumVersion: "2.1.259" });
		return new Response(null, { status: 404 });
	}) as typeof fetch;
	const statuses: NativeSubscriptionStatus[] = (["github-copilot", "xai"] as const).map((id) => ({ ...emptySubscriptionStatus(id), available: true, connected: connected.includes(id), connectionId: connected.includes(id) ? `local-${id}` : null }));
	const chatgptBridge: ChatGPTControlBridge = {
		status: async () => chatgpt, login: async () => chatgpt, cancel: async () => chatgpt, select: async () => chatgpt,
		disconnect: async () => chatgpt, logout: async () => chatgpt, consent: async () => chatgpt, onChange: () => () => {},
	};
	const native: NativeSubscriptionControlBridge = {
		status: async () => structuredClone(statuses), usage: async () => null,
		login: async () => {}, cancel: async () => {}, respond: async () => {}, open: async () => {}, retry: async () => {},
		disconnect: async () => {}, consent: async () => {}, onChange: () => () => {},
	};
	window.lh = { expandWindow() {}, chatgpt: chatgptBridge, subscriptions: native };
	return calls;
}
async function mount(onOpenKeys = () => {}) {
	host = document.createElement("div"); document.body.append(host); root = createRoot(host);
	await act(async () => root!.render(<InteractionLayersProvider><ChatGPTUIProvider><NativeSubscriptionUIProvider><ProvidersSection onOpenKeys={onOpenKeys} /></NativeSubscriptionUIProvider></ChatGPTUIProvider></InteractionLayersProvider>));
}
const byTest = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
/** A SubscriptionRow's name and the status line under it. */
function row(testid: string) {
	const element = byTest(testid); assert(element, `missing row ${testid}`);
	const name = element.querySelector(".font-medium")!;
	return { name: name.textContent, status: name.nextElementSibling?.textContent, buttons: [...element.querySelectorAll("button")].map((b) => b.getAttribute("role") === "switch" ? `switch:${b.getAttribute("aria-checked")}` : b.textContent) };
}
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); root = undefined; host = undefined; delete window.lh; globalThis.fetch = originalFetch; });

test("Providers lists the API keys row first, then Subscriptions; the keys row counts saved keys and opens the sub-page", async () => {
	fixture({ keys: [{ id: "OPENAI_API_KEY", present: true }, { id: "TAVILY_API_KEY", present: true }, { id: "DEEPGRAM_API_KEY", present: false }] });
	let opened = 0;
	await mount(() => { opened++; });
	const groups = [...host!.children].map((el) => el.getAttribute("data-testid"));
	assert.deepEqual(groups, ["group-api-keys", "group-subscriptions"]);
	assert.equal(byTest("group-subscriptions").querySelector("p")?.textContent, "Subscriptions");
	assert.equal(byTest("open-api-keys").textContent, "API keys2 keys set");
	await act(async () => byTest("open-api-keys").click());
	assert.equal(opened, 1);
});

test("the API keys row says when no key is set", async () => {
	fixture({ keys: [{ id: "OPENAI_API_KEY", present: false }] }); await mount();
	assert.equal(byTest("open-api-keys").textContent, "API keysNo keys set");
});

test("Subscriptions shows ChatGPT, Claude (Claude Code), GitHub Copilot and Grok in order, each with its status and control", async () => {
	fixture({ connected: ["xai"] }); await mount();
	const rows = [...byTest("subscription-connections").children].map((el) => el.getAttribute("data-testid"));
	assert.deepEqual(rows, ["chatgpt-connection", "claude-code-installation", "github-copilot-connection", "xai-connection"]);
	assert.deepEqual(row("chatgpt-connection"), { name: "ChatGPT", status: "Not connected", buttons: ["Connect"] });
	assert.deepEqual(row("claude-code-installation"), { name: "Claude", status: "Off", buttons: ["switch:false"] });
	assert.deepEqual(row("github-copilot-connection"), { name: "GitHub Copilot", status: "Not connected", buttons: ["Connect"] });
	assert.deepEqual(row("xai-connection"), { name: "Grok", status: "Connected", buttons: ["Manage…"] });
});

test("turning on the Claude row checks Claude Code in place and offers Check again", async () => {
	const calls = fixture(); await mount();
	await act(async () => byTest("claude-code-installation").querySelector<HTMLElement>('[role="switch"]')!.click());
	assert.deepEqual(row("claude-code-installation"), { name: "Claude", status: "Claude Code · Not found", buttons: ["Check again", "switch:true"] });
	assert(calls.indexOf("PUT /api/settings/claudeCode") < calls.indexOf("GET /api/claude-code"));
});
