import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { AnyRouter } from "@tanstack/react-router";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { Maximize2Icon, Minimize2Icon, XIcon } from "lucide-react";
import {
  createContext,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { cn } from "../../lib/utils";
import {
  type SessionPlace,
  type SessionSplit,
  MAX_SESSIONS,
  placeSession,
  readSessionSplit,
  removeSession,
  sessionTarget,
  slotOf,
  updateSessionSplit,
} from "../../sessionSplitStore";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  type ThreadRouteTarget,
} from "../../threadRoutes";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { trackDrag } from "./PaneControls";
import {
  contains,
  findPaneDrop,
  paneIdsOf,
  type PaneNode,
  paneRect,
  type PaneRect,
} from "./paneLayout";
import {
  isThreadContextOver,
  readThreadContextDragGhost,
  useThreadContextDragGhost,
  useThreadContextDrop,
} from "./threadContextDrag";

/** Below this width a new session goes under the focused one instead of beside it. */
const MIN_SESSION_PX = 360;

/** This session's place among several on screen; null while it is the only one. */
export const SessionPaneContext = createContext<{
  readonly id: string;
  readonly focused: boolean;
  readonly expanded: boolean;
  /** Too narrow for a side panel beside the chat, so the panel goes under it. */
  readonly narrow: boolean;
} | null>(null);

export const showSession = (router: AnyRouter, target: ThreadRouteTarget, replace = false) =>
  target.kind === "server"
    ? router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(target.threadRef),
        replace,
      })
    : router.navigate({
        to: "/draft/$draftId",
        params: buildDraftThreadRouteParams(target.draftId),
        replace,
      });

const sessionArea = () => document.querySelector<HTMLElement>("[data-session-area]");

const rectOf = (element: Element): PaneRect => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
};

const DEFAULT_MOTION_MS = 240;
const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
const GONE: Keyframe = { opacity: 0, transform: "scale(0.96)" };

/** How to animate `element`, or null for a user who asks the system for less motion. */
function motionIn(element: Element): KeyframeAnimationOptions | null {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const chosen = Number.parseFloat(
    getComputedStyle(element).getPropertyValue("--panel-animation-duration"),
  );
  // Panel animations are off (0) by default. The split view moves anyway.
  return { duration: chosen || DEFAULT_MOTION_MS, easing: EASE_OUT };
}

const frameOf = (area: Element, id: string) =>
  area.querySelector<HTMLElement>(`[data-session-pane="${CSS.escape(id)}"]`);

const arrangement = (node: PaneNode): string =>
  typeof node === "string"
    ? node
    : `${node.axis}(${arrangement(node.first)},${arrangement(node.second)})`;

/** Slides sessions to their new places and fades new ones in, once `layout` arranges them anew. */
export function useSessionMotion(area: HTMLElement | null, layout: PaneNode) {
  const shown = useRef<PaneNode | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the sessions' slide before the commit that moved them paints, and tells hosted web pages, which only watch their size, where they are
  useLayoutEffect(() => {
    if (!area) return;
    const before = shown.current;
    shown.current = layout;
    // A dragged divider has already moved them.
    if (before !== null && arrangement(before) !== arrangement(layout)) {
      const bounds = rectOf(area);
      const motion = motionIn(area);
      const moves = paneIdsOf(layout).flatMap((id) => {
        const frame = frameOf(area, id);
        const from = paneRect(before, id, bounds);
        const to = paneRect(layout, id, bounds)!;
        if (!frame || !motion) return [];
        // Uncovering a session that grew costs no layout, unlike animating its size.
        const start = from
          ? {
              transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)`,
              clipPath: `inset(0 ${Math.max(0, to.width - from.width)}px ${Math.max(0, to.height - from.height)}px 0)`,
            }
          : { ...GONE, clipPath: "inset(0)" };
        const end = { opacity: 1, transform: "none", clipPath: "inset(0)" };
        return [frame.animate([start, end], motion).finished];
      });
      void Promise.allSettled(moves).then(() => window.dispatchEvent(new Event("resize")));
    }
    window.dispatchEvent(new Event("resize"));
  }, [area, layout]);
}

export async function closeSession(router: AnyRouter, id: string) {
  const frame = sessionArea() && frameOf(sessionArea()!, id);
  const motion = frame && motionIn(frame);
  if (motion && (readSessionSplit()?.slots.length ?? 0) > 1) {
    await frame.animate([{}, GONE], { ...motion, fill: "forwards" }).finished.catch(() => {});
  }
  const split = readSessionSplit();
  const next = updateSessionSplit((current) => removeSession(current, id));
  if (!next || next === split || split?.focusedId !== id) return;
  void showSession(router, sessionTarget(next, next.focusedId)!, true);
}

const toTarget = (threadRef: ScopedThreadRef): ThreadRouteTarget => ({ kind: "server", threadRef });

/** Opens sessions at `place`, the others next to the first. False when some found no room. */
export function openSessionsAt(
  router: AnyRouter,
  threadRefs: ReadonlyArray<ScopedThreadRef>,
  place: SessionPlace,
): boolean {
  const targets = threadRefs.map(toTarget);
  let next: SessionPlace = place;
  const split = updateSessionSplit((current) =>
    targets.reduce((placed: SessionSplit, target) => {
      const result = placeSession(placed, target, next);
      const slot = slotOf(result, target);
      // Only the first takes another's place, or the next one would take it from the first.
      if (slot) next = { side: place.side === "over" ? "right" : place.side, target: slot.id };
      return result;
    }, current),
  );
  if (split && targets[0] && slotOf(split, targets[0])) void showSession(router, targets[0]);
  return split !== null && targets.every((target) => slotOf(split, target));
}

export const canOpenSessionBeside = (threadRef: ScopedThreadRef) => {
  const split = readSessionSplit();
  return (
    split !== null &&
    split.slots.length < MAX_SESSIONS &&
    sessionArea() !== null &&
    !slotOf(split, toTarget(threadRef))
  );
};

/** Opens a session next to the focused one, as Option+click in the sidebar asks. */
export function openSessionBeside(router: AnyRouter, threadRef: ScopedThreadRef) {
  const split = readSessionSplit();
  const area = sessionArea();
  if (!split || !area) return;
  const beside = { side: "right", target: split.focusedId } as const;
  const target = toTarget(threadRef);
  const placed = placeSession(split, target, beside);
  const slot = slotOf(placed, target);
  const wide = slot && paneRect(placed.layout, slot.id, rectOf(area))!.width >= MIN_SESSION_PX;
  openSessionsAt(router, [threadRef], wide ? beside : { ...beside, side: "bottom" });
}

export interface SessionDrop {
  readonly place: SessionPlace;
  /** Where the session lands, once the others have made room. */
  readonly rect: PaneRect;
}

export function sessionDropAt(
  area: HTMLElement,
  point: { readonly x: number; readonly y: number },
  target: ThreadRouteTarget,
): SessionDrop | null {
  const split = readSessionSplit();
  if (!split) return null;
  const bounds = rectOf(area);
  const panes = new Map(
    [...area.querySelectorAll<HTMLElement>("[data-session-pane]")].map((pane) => [
      pane.dataset.sessionPane!,
      rectOf(pane),
    ]),
  );
  const open = slotOf(split, target);
  if (!open && split.slots.length >= MAX_SESSIONS) {
    const over = [...panes].find(([, rect]) => contains(rect, point));
    return over ? { place: { side: "over", target: over[0] }, rect: over[1] } : null;
  }
  const place = findPaneDrop(point, bounds, panes, open?.id ?? "");
  if (!place) return null;
  const placed = placeSession(split, target, place);
  const slot = slotOf(placed, target);
  const rect = slot && paneRect(placed.layout, slot.id, bounds);
  return rect ? { place, rect } : null;
}

export function SessionDropPreview({ place, rect }: SessionDrop) {
  const { left, top, width, height } = rect;
  return createPortal(
    <div
      aria-hidden
      data-session-drop-preview
      className="pointer-events-none fixed z-50 flex origin-center scale-100 items-center justify-center rounded-lg bg-background/85 ring-2 ring-info transition-[left,top,width,height,opacity,scale] duration-200 ease-out ring-inset motion-reduce:transition-none starting:scale-95 starting:opacity-0"
      style={{ left, top, width, height }}
    >
      <span className="absolute inset-0 rounded-lg bg-info/10" />
      <span className="relative rounded-full bg-info px-3 py-1.5 text-sm font-medium text-white shadow-lg">
        {place.side === "over" ? <T>Replace</T> : <T>Split view</T>}
      </span>
    </div>,
    document.body,
  );
}

/** Shows where a thread dragged from the sidebar would land in `area`, and opens it there. */
export function SessionDropTarget({ area }: { readonly area: HTMLElement }) {
  const gt = useGT();
  const router = useRouter();
  const ghost = useThreadContextDragGhost();
  const dragged = ghost?.threads?.[0];
  const areaRef = useRef(area);
  const open = (threadRefs: ReadonlyArray<ScopedThreadRef>) => {
    const point = readThreadContextDragGhost();
    const drop = point && threadRefs[0] && sessionDropAt(area, point, toTarget(threadRefs[0]));
    if (drop && openSessionsAt(router, threadRefs, drop.place)) return;
    if (threadRefs.every((ref) => slotOf(readSessionSplit()!, toTarget(ref)))) return;
    toastManager.add({
      type: "info",
      title: gt`Split view shows up to ${{ count: MAX_SESSIONS }} sessions. Close one first.`,
    });
  };
  useThreadContextDrop(areaRef, null, "sessions", open);
  if (!ghost || !dragged || !isThreadContextOver(area)) return null;
  const drop = sessionDropAt(area, ghost, toTarget(dragged));
  return drop ? <SessionDropPreview {...drop} /> : null;
}

/** A session's title in its title bar. With others beside it, a tab that moves and closes it. */
export function SessionTab({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const router = useRouter();
  const session = use(SessionPaneContext);
  const [drop, setDrop] = useState<SessionDrop | null>(null);
  const dragged = useRef(false);
  const id = session?.id;
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    dragged.current = false;
    const area = event.currentTarget.closest<HTMLElement>("[data-session-area]");
    const split = readSessionSplit();
    const target = split && id ? sessionTarget(split, id) : undefined;
    const pressed = event.target as Element;
    if (event.button !== 0 || !area || !target) return;
    if (pressed.closest("input, [data-session-action]")) return;
    let latest: SessionDrop | null = null;
    trackDrag(event, {
      start: () => {
        dragged.current = true;
      },
      move: (point) => {
        latest = sessionDropAt(area, point, target);
        setDrop(latest);
      },
      drop: () => {
        const place = latest?.place;
        if (place) updateSessionSplit((current) => placeSession(current, target, place));
      },
      end: () => setDrop(null),
    });
  };
  const toggleExpanded = () => {
    updateSessionSplit(({ expanded, ...split }) =>
      expanded ? split : { ...split, expanded: true },
    );
  };
  return (
    <div
      data-session-tab
      className={cn(
        session
          ? "flex h-8 min-w-0 cursor-grab touch-none items-center gap-1 rounded-lg border border-transparent pr-1 pl-2.5 transition-colors duration-200 ease-out [-webkit-app-region:no-drag] motion-reduce:transition-none"
          : "contents",
        // The focused session's tools are at the other end of the bar.
        session?.focused && "max-w-[calc(100%-7rem)] border-border/70 bg-accent",
        session && !session.focused && "max-w-full text-muted-foreground",
      )}
      onPointerDown={session ? onPointerDown : undefined}
      onClickCapture={(event) => {
        // The click that ends a drag is not one on the title.
        if (!dragged.current) return;
        dragged.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {children}
      {session?.focused ? (
        <span data-session-action className="flex shrink-0 items-center">
          <SessionTabButton
            label={session.expanded ? gt`Show all sessions` : gt`Expand this session`}
            onClick={toggleExpanded}
          >
            {session.expanded ? (
              <Minimize2Icon className="size-3" />
            ) : (
              <Maximize2Icon className="size-3" />
            )}
          </SessionTabButton>
          <SessionTabButton
            label={gt`Close this session's view`}
            onClick={() => void closeSession(router, session.id)}
          >
            <XIcon className="size-3.5" />
          </SessionTabButton>
        </span>
      ) : null}
      {drop ? <SessionDropPreview {...drop} /> : null}
    </div>
  );
}

function SessionTabButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={props.label}
          size="icon-xs"
          variant="ghost-muted"
          onClick={props.onClick}
        >
          {props.children}
        </Button>
      }
      label={props.label}
      side="bottom"
    />
  );
}
