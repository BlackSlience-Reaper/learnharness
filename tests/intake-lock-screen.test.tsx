/**
 * FIRST-RUN ONBOARDING (components/intake-lock.tsx), mounted in linkedom
 * with a stubbed fetch and router:
 *   - the setup card: shown until a provider is connected and the models
 *     are chosen, its steps open setup, nothing dismisses it, the page
 *     beside it goes inert;
 *   - the quick identity check: a locked send opens it, Start / Continue go
 *     to an intake, closing it is stored and locks the composer;
 *   - the composer lock: one "Verification Required" button that reopens
 *     the check;
 *   - the lock hook follows the server's state live.
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import type { IntakeLockState } from "../src/core/index.ts";
import { installModalDom } from "./modal-dom.ts";

const LOCKED: IntakeLockState = { locked: true, resumeChatId: null, composerLocked: false };
const memoryWrites: string[] = [];
const EMPTY_VIEW = {
	topics: [{ id: "profile", name: "Profile", description: "Identity and background facts", updatedAt: new Date().toISOString(), entryCount: 0, tokens: 0 }],
	entryCount: 0, tokens: 0,
	limits: { capacityTokens: 500_000, topicTokens: 8000, profileTokens: 2000, entryChars: 600, topicNameChars: 40, topicDescriptionChars: 120, topics: 300 },
	spend: { runs: 0, dollars: 0, unpricedRuns: 0 },
};
const SLOTS = { strong: { model: { provider: "a", id: "s" } }, cheap: { model: { provider: "a", id: "c" } }, vision: { model: { provider: "a", id: "v" } } };

const catalog = (keyPresent: boolean, slotsSaved: boolean) => ({
	providers: [{ id: "a", label: "A", keyPresent }],
	models: [],
	slots: slotsSaved ? SLOTS : {},
});

async function fixture(
	options: { keyPresent?: boolean; slotsSaved?: boolean; lockResponses?: IntakeLockState[] },
	run: (f: {
		render: (node: React.ReactNode) => Promise<void>;
		$: (testid: string) => HTMLElement | null;
		click: (testid: string) => Promise<void>;
		type: (testid: string, value: string) => Promise<void>;
		submit: (testid: string) => Promise<void>;
		settle: () => Promise<void>;
		pushed: string[];
		lockReads: () => number;
		posts: () => number;
		dom: ReturnType<typeof parseHTML>;
	}) => Promise<void>,
) {
	const dom = parseHTML("<!doctype html><html><head></head><body><div id='root'></div></body></html>");
	// React listens for text input through `oninput` (see memory-section.test).
	Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
	const pushed: string[] = [];
	const lockResponses = [...(options.lockResponses ?? [])];
	let reads = 0;
	let postCount = 0;
	let current: IntakeLockState = lockResponses[0] ?? LOCKED;
	const globals = {
		window: dom.window, self: dom.window, document: dom.document,
		HTMLElement: dom.window.HTMLElement, Element: dom.window.Element,
		IS_REACT_ACT_ENVIRONMENT: true,
		fetch: (async (url: unknown, init?: RequestInit) => {
			const u = String(url);
			if (u === "/api/models") return Response.json(catalog(options.keyPresent ?? true, options.slotsSaved ?? true));
			if (u.startsWith("/api/memory?")) return Response.json(EMPTY_VIEW);
			if (u === "/api/memory/ops" || u === "/api/memory/instruct") { memoryWrites.push(u); return Response.json({ error: "locked" }, { status: 403 }); }
			if (u === "/api/memory/intake-lock") {
				if (init?.method === "POST") {
					postCount++;
					current = { ...current, composerLocked: current.locked };
					return Response.json(current);
				}
				reads++;
				if (lockResponses.length) current = (lockResponses.length > 1 ? lockResponses.shift() : lockResponses[0])!;
				return Response.json(current);
			}
			throw new Error(`unexpected fetch: ${u}`);
		}) as typeof fetch,
	};
	const saved = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	Object.assign(globalThis, globals);
	const restoreModal = installModalDom(dom);
	const { createRoot } = await import("react-dom/client");
	const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
	const router = { bfcacheId: "fixture", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push(href: string) { pushed.push(href); }, replace() {}, async prefetch() {} };
	const root = createRoot(document.querySelector("#root")!);
	const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); }); };
	const $ = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
	try {
		await run({
			render: async (node) => {
				await act(async () => {
					root.render(<AppRouterContext.Provider value={router as never}><InteractionLayersProvider>{node}</InteractionLayersProvider></AppRouterContext.Provider>);
				});
				await settle();
			},
			$,
			click: async (testid) => {
				const el = $(testid);
				assert.ok(el, `missing ${testid}`);
				await act(async () => { el.dispatchEvent(new dom.window.Event("click", { bubbles: true, cancelable: true })); });
				await settle();
			},
			type: async (testid, value) => {
				await act(async () => {
					const el = $(testid) as HTMLInputElement;
					assert.ok(el, `missing ${testid}`);
					el.value = value;
					(el as unknown as { _valueTracker?: { setValue(v: string): void } })._valueTracker?.setValue("__stale__");
					el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
				});
			},
			submit: async (testid) => {
				await act(async () => { $(testid)!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
				await settle();
			},
			settle,
			pushed,
			lockReads: () => reads,
			posts: () => postCount,
			dom,
		});
	} finally {
		await act(async () => { root.unmount(); });
		restoreModal();
		for (const [key, descriptor] of saved) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
}

const { ComposerLock, SetupLock, useIntakeLock, useQuickCheck } = await import("../components/intake-lock.tsx");
const { useOptionalInteractionLayers } = await import("../components/interaction-layers.tsx");

/** A lockable page in miniature, wired the way home is. */
function Page({ initial, initialConfigured = true, onOpenSetup = () => {} }: {
	initial?: IntakeLockState;
	initialConfigured?: boolean;
	onOpenSetup?: () => void;
}) {
	const lock = useIntakeLock(initial);
	const quickCheck = useQuickCheck(lock);
	const send = () => { if (lock.locked) quickCheck.openCheck(); };
	return (
		<div data-testid="page" className="relative">
			<div data-testid="page-body">
				<ComposerLock locked={quickCheck.composerLocked} onVerify={quickCheck.openCheck}>
					<p data-testid="composer">my draft</p>
					<button type="button" data-testid="send" onClick={send}>Send</button>
				</ComposerLock>
			</div>
			<SetupLock initialConfigured={initialConfigured} onOpenSetup={onOpenSetup} />
			{quickCheck.dialog}
		</div>
	);
}

// ─── The setup card ──────────────────────────────────────────────────────────

it("setup card: no provider — Connect opens setup, Choose waits, nothing dismisses it", async () => {
	await fixture({ keyPresent: false, slotsSaved: false }, async ({ render, $, click }) => {
		let opened = 0;
		let controller: ReturnType<typeof useOptionalInteractionLayers> = null;
		function Probe() { controller = useOptionalInteractionLayers(); return null; }
		await render(<><Probe /><Page initial={undefined} initialConfigured={false} onOpenSetup={() => opened++} /></>);
		const card = $("setup-lock");
		assert.ok(card, "the setup card is shown");
		assert.match(card.textContent!, /Welcome to Lumen Study/);
		assert.match(card.textContent!, /Connect a model provider \(to do\)/);
		assert.match(card.textContent!, /An API key or a subscription/);
		assert.match(card.textContent!, /Choose your models \(to do\)/);
		assert.doesNotMatch(card.textContent!, /intake/i, "the intake is not part of setup");
		assert.equal(($("setup-lock-choose") as HTMLButtonElement).disabled, true);
		assert.equal(card.querySelector("[aria-label='Close']"), null, "no close control");
		assert.equal($("page-body")!.hasAttribute("inert"), true, "the page underneath is inert");
		await click("setup-lock-connect");
		assert.equal(opened, 1);
		const top = controller!.getTopLayer();
		assert.equal(top?.rootRef.current, card);
		let outcome: string | undefined;
		await act(async () => { outcome = controller!.requestClose(top!.id, "escape"); });
		assert.equal(outcome, "blocked");
		assert.ok($("setup-lock"));
	});
});

it("setup card: provider connected, models not chosen — the Choose step is next", async () => {
	await fixture({ keyPresent: true, slotsSaved: false }, async ({ render, $, click }) => {
		let opened = 0;
		await render(<Page initial={undefined} initialConfigured={false} onOpenSetup={() => opened++} />);
		const card = $("setup-lock")!;
		assert.match(card.textContent!, /Connect a model provider \(done\)/);
		assert.equal($("setup-lock-connect"), null);
		assert.equal(($("setup-lock-choose") as HTMLButtonElement).disabled, false);
		await click("setup-lock-choose");
		assert.equal(opened, 1);
	});
});

it("setup card: gone once a provider is connected and the models are chosen", async () => {
	await fixture({ keyPresent: true, slotsSaved: true }, async ({ render, $ }) => {
		await render(<Page initial={undefined} initialConfigured />);
		assert.equal($("setup-lock"), null);
		assert.equal($("page-body")!.hasAttribute("inert"), false);
	});
});

// ─── The quick identity check ─────────────────────────────────────────────────

it("locked: the page stays usable until a send, which opens the quick check", async () => {
	await fixture({}, async ({ render, $, click, pushed }) => {
		await render(<Page initial={LOCKED} />);
		assert.equal($("quick-check"), null, "nothing before a send");
		assert.ok($("composer"));
		assert.equal($("verification-required"), null);
		await click("send");
		const card = $("quick-check");
		assert.ok(card, "the send opens the check");
		assert.match(card.textContent!, /Quick identity check/);
		assert.match(card.textContent!, /This should only take 2 minutes\./);
		assert.match(card.textContent!, /You.ll need:/);
		assert.match(card.textContent!, /Your background/);
		assert.match(card.textContent!, /What you want to learn/);
		assert.match(card.textContent!, /Any notes to share \(optional\)/);
		assert.equal($("quick-check-start")!.textContent, "Start");
		assert.equal($("quick-check-start-new"), null);
		assert.equal($("composer")!.textContent, "my draft", "the draft stays");
		await click("quick-check-start");
		assert.deepEqual(pushed, ["/chat/new?mode=intake"]);
	});
});

it("an unsaved intake: Continue reopens it, Start a new check starts fresh", async () => {
	const resume: IntakeLockState = { locked: true, resumeChatId: "chat_intake1", composerLocked: false };
	await fixture({ lockResponses: [resume] }, async ({ render, $, click, pushed }) => {
		await render(<Page initial={resume} />);
		await click("send");
		assert.equal($("quick-check-start")!.textContent, "Continue");
		await click("quick-check-start");
		await click("quick-check-start-new");
		assert.deepEqual(pushed, ["/chat/chat_intake1", "/chat/new?mode=intake"]);
	});
});

it("closing the check is stored and locks the composer; Verification Required reopens it", async () => {
	await fixture({}, async ({ render, $, click, posts }) => {
		await render(<Page initial={LOCKED} />);
		await click("send");
		await click("quick-check-close");
		assert.equal($("quick-check"), null, "closed");
		assert.equal(posts(), 1, "the close is stored server-side");
		const button = $("verification-required");
		assert.ok(button, "the composer is locked");
		assert.equal(button.textContent, "Verification Required");
		assert.equal($("composer")!.closest("[hidden]") !== null, true, "the composer is hidden, its draft kept");
		assert.equal($("composer")!.textContent, "my draft");
		await click("verification-required");
		assert.ok($("quick-check"), "reopened");
	});
});

it("a composer locked on load stays locked (the stored flag)", async () => {
	const stored: IntakeLockState = { locked: true, resumeChatId: null, composerLocked: true };
	await fixture({ lockResponses: [stored] }, async ({ render, $ }) => {
		await render(<Page initial={stored} />);
		assert.ok($("verification-required"));
	});
});

it("unlocking lifts the composer lock and the check", async () => {
	const stored: IntakeLockState = { locked: true, resumeChatId: null, composerLocked: true };
	await fixture({ lockResponses: [stored, { locked: false, resumeChatId: null }] }, async ({ render, $, dom, settle }) => {
		await render(<Page initial={stored} />);
		assert.ok($("verification-required"));
		await act(async () => { dom.window.dispatchEvent(new dom.window.CustomEvent("lh:settings-saved", { detail: { section: "memory" } })); });
		await settle();
		assert.equal($("verification-required"), null);
		await act(async () => { $("send")!.dispatchEvent(new dom.window.Event("click", { bubbles: true })); });
		await settle();
		assert.equal($("quick-check"), null, "an unlocked send opens nothing");
	});
});

// ─── The lock hook ───────────────────────────────────────────────────────────

it("re-reads on mount: a stale server value is corrected", async () => {
	await fixture({ lockResponses: [{ locked: false, resumeChatId: null }] }, async ({ render, $, click, lockReads }) => {
		await render(<Page initial={LOCKED} />);
		assert.equal(lockReads(), 1);
		await click("send");
		assert.equal($("quick-check"), null);
	});
});

it("an intake page never reads and is never locked", async () => {
	await fixture({}, async ({ render, $, click, dom, settle, lockReads }) => {
		await render(<Page initial={undefined} />);
		await act(async () => { dom.window.dispatchEvent(new dom.window.CustomEvent("lh:settings-saved", { detail: { section: "memory" } })); });
		await settle();
		assert.equal(lockReads(), 0);
		await click("send");
		assert.equal($("quick-check"), null);
	});
});

// ─── Settings → Memory ───────────────────────────────────────────────────────

const { MemorySection } = await import("../components/settings/memory-section.tsx");

function MemoryPage({ onNavigate }: { onNavigate?: () => void }) {
	return <MemorySection memory={undefined} projectId="default" onSectionChange={() => true} agent={undefined} onAgentChange={() => {}} onNavigate={onNavigate} />;
}

it("Settings → Memory, locked: an instruction or a hand edit opens the check and writes nothing", async () => {
	memoryWrites.length = 0;
	await fixture({}, async ({ render, $, click, type, submit, pushed }) => {
		let navigated = 0;
		await render(<MemoryPage onNavigate={() => navigated++} />);
		await type("memory-instruct-input", "I study EE");
		await submit("memory-instruct-form");
		assert.ok($("quick-check"), "the instruction opens the check");
		assert.equal(($("memory-instruct-input") as HTMLTextAreaElement).value, "I study EE", "the instruction stays");
		await click("quick-check-start");
		assert.deepEqual(pushed, ["/chat/new?mode=intake"]);
		assert.equal(navigated, 1, "Start leaves Settings");
		await click("memory-topic-new");
		await type("memory-topic-new-name", "Circuits");
		await type("memory-topic-new-description", "What they know about circuits");
		await submit("memory-topic-new-form");
		assert.ok($("quick-check"), "a hand edit opens the check");
		assert.deepEqual(memoryWrites, [], "nothing is sent to the memory routes");
	});
});

it("Settings → Memory, check closed before: the instruction box is the Verification Required button", async () => {
	const stored: IntakeLockState = { locked: true, resumeChatId: null, composerLocked: true };
	await fixture({ lockResponses: [stored] }, async ({ render, $, click }) => {
		await render(<MemoryPage />);
		assert.ok($("verification-required"));
		assert.ok($("memory-instruct-form")!.closest("[hidden]"), "the instruction box is hidden");
		await click("verification-required");
		assert.ok($("quick-check"));
	});
});

it("Settings → Memory, unlocked: the instruction box is shown and no check opens", async () => {
	await fixture({ lockResponses: [{ locked: false, resumeChatId: null }] }, async ({ render, $ }) => {
		await render(<MemoryPage />);
		assert.equal($("verification-required"), null);
		assert.equal($("memory-instruct-form")!.closest("[hidden]"), null);
	});
});
