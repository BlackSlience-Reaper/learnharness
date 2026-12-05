"use client";

import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { kindOpen, useDisclosure } from "@/components/disclosure-store";
import { useAppearance } from "@/components/settings/appearance";
import {
  Collapsible,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { InToolRunGroupContext, thinkingPreview } from "@/components/thinking-preview";
import { BrailleSpinner } from "@/components/braille-spinner";
import type { AnimationEvent, ComponentProps, ReactNode } from "react";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Streamdown } from "streamdown";

import { transformMathDelimiters } from "@/src/core";
import { streamdownPlugins, streamdownRehypePlugins, streamdownRemend } from "./message";
import { mdComponents } from "@/components/md-blocks";
import { Shimmer } from "./shimmer";

interface ReasoningContextValue {
  isStreaming: boolean;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  /** The trigger's aria-controls target: the content element's id. */
  contentId: string;
  /** Inside a fold group: the Claude-style one-line row (ThinkingRow);
   *  ReasoningContent draws it and ReasoningTrigger draws nothing. */
  row: boolean;
}

const ReasoningContext = createContext<ReasoningContextValue | null>(null);

export const useReasoning = () => {
  const context = useContext(ReasoningContext);
  if (!context) {
    throw new Error("Reasoning components must be used within Reasoning");
  }
  return context;
};

export type ReasoningProps = Omit<ComponentProps<typeof Collapsible>, "defaultOpen"> & {
  isStreaming?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Starts collapsed and keeps its own state, outside the Agent thinking
   *  setting and its toggle-all shortcut: a folded recap of prose the
   *  learner already has (owner, 2026-12-02). A click still opens it. */
  startCollapsed?: boolean;
};

const AUTO_CLOSE_DELAY = 1000;

export const Reasoning = memo(
  ({
    className,
    isStreaming = false,
    open,
    onOpenChange,
    startCollapsed = false,
    children,
    ...props
  }: ReasoningProps) => {
    // The row starts at the Agent thinking setting (factory: collapsed)
    // and never auto-opens on streaming (owner, streaming round
    // 2026-10-01): an auto-open effect re-fought a manual collapse, so
    // the block "wasn't collapsible until it finished".
    const [kindRowOpen, setKindRowOpen] = useDisclosure("agentThinking");
    const [loneOpen, setLoneOpen] = useState(false);
    const ownOpen = startCollapsed ? loneOpen : kindRowOpen;
    const setOwnOpen = startCollapsed ? setLoneOpen : setKindRowOpen;
    const expandByDefault = useAppearance().appearance.expandByDefault.agentThinking;
    const isOpen = open ?? ownOpen;
    const setIsOpen = useCallback(
      (next: boolean) => {
        setOwnOpen(next);
        onOpenChange?.(next);
      },
      [setOwnOpen, onOpenChange]
    );
    const hasEverStreamedRef = useRef(isStreaming);
    const [hasAutoClosed, setHasAutoClosed] = useState(false);

    // Auto-close when streaming ends (once only, and only if it ever
    // streamed) tidies a row the learner opened by itself. When every row
    // of the kind is open, by the setting or a shortcut, closing this one
    // would leave the chat in mixed states, so it stays open.
    useEffect(() => {
      if (
        !kindOpen("agentThinking", expandByDefault) &&
        hasEverStreamedRef.current &&
        !isStreaming &&
        isOpen &&
        !hasAutoClosed
      ) {
        const timer = setTimeout(() => {
          if (kindOpen("agentThinking", expandByDefault)) return;
          setIsOpen(false);
          setHasAutoClosed(true);
        }, AUTO_CLOSE_DELAY);

        return () => clearTimeout(timer);
      }
    }, [expandByDefault, isStreaming, isOpen, setIsOpen, hasAutoClosed]);

    const handleOpenChange = useCallback(
      (newOpen: boolean) => {
        setIsOpen(newOpen);
      },
      [setIsOpen]
    );

    const contentId = useId();
    // A recap is prose, not thinking: it keeps its own row everywhere.
    const row = useContext(InToolRunGroupContext) && !startCollapsed;
    const contextValue = useMemo(
      () => ({ isOpen, isStreaming, setIsOpen, contentId, row }),
      [isOpen, isStreaming, setIsOpen, contentId, row]
    );

    return (
      <ReasoningContext.Provider value={contextValue}>
        <Collapsible
          className={cn("not-prose mb-4", className)}
          onOpenChange={handleOpenChange}
          open={isOpen}
          {...props}
        >
          {children}
        </Collapsible>
      </ReasoningContext.Provider>
    );
  }
);

export type ReasoningTriggerProps = ComponentProps<
  typeof CollapsibleTrigger
> & {
  getThinkingMessage?: (isStreaming: boolean) => ReactNode;
};

/* The settled label (owner round, 2026-10-05): static "Agent's thinking" —
   the duration was live-turn state that died on remount anyway ("thought
   for a few seconds"), bookkeeping for information we knowingly lose. The
   label pairs with the user's collapsed "Your thinking" rows — one
   language; motion (spinner + shimmer) stays the working signal. */
const defaultGetThinkingMessage = (isStreaming: boolean) => {
  if (isStreaming) {
    return <Shimmer duration={1}>Thinking...</Shimmer>;
  }
  return <p>Agent’s thinking</p>;
};

export const ReasoningTrigger = memo(
  ({
    className,
    children,
    getThinkingMessage = defaultGetThinkingMessage,
    ...props
  }: ReasoningTriggerProps) => {
    const { isStreaming, isOpen, contentId, row } = useReasoning();
    if (row) return null;

    return (
      <CollapsibleTrigger
        // The content is ours, not Radix's (see ReasoningContent), so its
        // id is ours too; like Radix, only an open block names it.
        aria-controls={isOpen ? contentId : undefined}
        className={cn(
          /* The heading register (owner round 4, 2026-10-05): the small
             mono caps of the card eyebrows — matching YOUR THINKING, whose
             rail offsets it by exactly the one-character difference. */
          "flex w-full items-center gap-2 text-muted-foreground text-xs font-medium uppercase tracking-wide transition-colors hover:text-foreground",
          className
        )}
        {...props}
        /* FOCUS HYGIENE (owner, keyboard round 2026-10-10): a pointer click
           on the thinking toggle must not leave focus here — the learner's
           next Enter submits, it must not re-toggle. Radix composes this
           with its own toggle handler. */
        onClick={(e) => blurAfterPointerClick(e)}
      >
        {children ?? (
          <>
            {/* The working-state grammar (owner, streaming round
                2026-10-01): the Braille spinner replaces the brain icon
                WHILE STREAMING ONLY — motion is the signal, so a finished
                row carries no icon at all, just text + chevron. Size:
                the component default (h-3) — IDENTICAL to the placeholder
                spinner (owner, 2026-10-02): the handoff between the two
                states must be visually seamless, one size everywhere. */}
            {isStreaming && <BrailleSpinner label="Thinking" />}
            {getThinkingMessage(isStreaming)}
            <ChevronDownIcon
              className={cn(
                "size-4 transition-transform",
                isOpen ? "rotate-180" : "rotate-0"
              )}
            />
          </>
        )}
      </CollapsibleTrigger>
    );
  }
);

export type ReasoningContentProps = Omit<ComponentProps<"div">, "children"> & {
  children: string;
};

// Shares message.tsx's Streamdown config (math delimiters, dark mermaid,
// remark-breaks) — reasoning renders the same contract as message text.

/** The thinking's text: inside a fold group the one-line row, elsewhere the open/close body. */
export const ReasoningContent = memo((props: ReasoningContentProps) =>
  useReasoning().row ? <ThinkingRow text={props.children} /> : <ReasoningBody {...props} />
);

/** The thinking text, rendered as the message's Markdown. */
function ThinkingMarkdown({ children }: { children: string }) {
  const { isStreaming } = useReasoning();
  return (
    <Streamdown components={mdComponents} plugins={streamdownPlugins} rehypePlugins={streamdownRehypePlugins} remend={streamdownRemend} isAnimating={isStreaming}>
      {transformMathDelimiters(children)}
    </Streamdown>
  );
}

/* THE ROW (owner, 2026-12-05: "like Claude", in Claude's register too: the
   prose sans at text-sm, not the mono UI caps): folded, one muted line - the
   thought's start, cut off - with a chevron at the right; while it streams
   the line fills in live. A click unfolds it in place: the line gives way to
   the full text, and the chevron at the top right folds it back. The Agent
   thinking setting and its toggle-all shortcut open and close it as before. */
function ThinkingRow({ text }: { text: string }) {
  const { isStreaming, isOpen, setIsOpen, contentId } = useReasoning();
  if (!isOpen) {
    const preview = thinkingPreview(text);
    return (
      <button
        type="button"
        data-testid="thinking-row"
        aria-expanded={false}
        onClick={(event) => { setIsOpen(true); blurAfterPointerClick(event); }}
        className="flex w-full min-w-0 cursor-pointer select-none items-center gap-2 text-left font-sans text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="min-w-0 flex-1 truncate">
          {preview || (isStreaming ? <Shimmer duration={1}>Thinking…</Shimmer> : "Thought")}
        </span>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 opacity-50" />
      </button>
    );
  }
  return (
    <div className="relative">
      <button
        type="button"
        data-testid="thinking-row"
        aria-expanded
        aria-controls={contentId}
        aria-label="Fold thinking"
        onClick={(event) => { setIsOpen(false); blurAfterPointerClick(event); }}
        className="absolute right-0 top-0.5 flex cursor-pointer items-center text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronDownIcon aria-hidden className="size-4 opacity-50" />
      </button>
      <div id={contentId} className="pr-6 font-sans text-sm text-muted-foreground">
        <ThinkingMarkdown>{text}</ThinkingMarkdown>
      </div>
    </div>
  );
}

/* The open/close content without Radix's CollapsibleContent (session-switch
   speed, 2026-12-05): Radix measures every block's size and reads its
   computed animation on mount, open or closed, forcing a layout per block.
   Nothing here uses those sizes. The behavior is Radix's: a block mounted
   open shows without the slide-in; opening slides in; closing keeps the
   text through the exit animation, then hides it. */
function ReasoningBody({ className, children, onAnimationEnd, style, ...props }: ReasoningContentProps) {
    // While this block still streams, its trailing open fence shows source,
    // never a compile on every delta (TikZ, Mermaid): ThinkingMarkdown.
    const { isOpen, contentId } = useReasoning();
    const nodeRef = useRef<HTMLDivElement>(null);
    const [wasOpen, setWasOpen] = useState(isOpen);
    const [closing, setClosing] = useState(false);
    // Only a toggle animates: a block mounted open (a session switch, the
    // setting) appears as it is.
    const [toggled, setToggled] = useState(false);
    if (wasOpen !== isOpen) {
      setWasOpen(isOpen);
      setToggled(true);
      setClosing(!isOpen);
    }
    const present = isOpen || closing;

    // A close with no exit animation (reduced motion, no animation CSS)
    // gets no animationend: hide at once. Read only on a close. A cancelled
    // exit (an ancestor hid it) ends the close too; React has no prop for it.
    useLayoutEffect(() => {
      const node = nodeRef.current;
      if (!closing) return;
      if (!node || getComputedStyle(node).animationName === "none") {
        setClosing(false);
        return;
      }
      const cancelled = (event: Event) => { if (event.target === node) setClosing(false); };
      node.addEventListener("animationcancel", cancelled);
      return () => node.removeEventListener("animationcancel", cancelled);
    }, [closing]);

    const settle = (event: AnimationEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget && !isOpen) setClosing(false);
    };

    return (
      <div
        data-slot="collapsible-content"
        data-state={isOpen ? "open" : "closed"}
        id={contentId}
        hidden={!present}
        ref={nodeRef}
        className={cn(
          "mt-4 text-sm",
          "data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:slide-in-from-top-2 text-muted-foreground outline-none data-[state=closed]:animate-out data-[state=open]:animate-in",
          className
        )}
        style={toggled ? style : { ...style, animationName: "none" }}
        onAnimationEnd={(event) => { settle(event); onAnimationEnd?.(event); }}
        {...props}
      >
        {present && <ThinkingMarkdown>{children}</ThinkingMarkdown>}
      </div>
    );
}

Reasoning.displayName = "Reasoning";
ReasoningTrigger.displayName = "ReasoningTrigger";
ReasoningContent.displayName = "ReasoningContent";
