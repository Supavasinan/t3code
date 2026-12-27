import { create } from "zustand";

import {
  paneIdsOf,
  placePane,
  type PaneNode,
  type PaneSide,
  readPaneNode,
  removePane,
} from "./components/chat/paneLayout";
import {
  resolveThreadRouteTarget,
  type ThreadRouteTarget,
  threadRouteTargetKey,
} from "./threadRoutes";

/** One session on screen. Its id outlives the thread it shows, so changing that remounts nothing. */
export interface SessionSlot {
  readonly id: string;
  readonly target: ThreadRouteTarget;
}

/** The sessions side by side. The focused one shows the route's thread, and the route decides it. */
export interface SessionSplit {
  readonly slots: ReadonlyArray<SessionSlot>;
  readonly layout: PaneNode;
  readonly focusedId: string;
  /** The focused session covers the others. */
  readonly expanded?: true;
  /** The thread of a focused session that closed, until the route leaves it too. */
  readonly left?: string;
  /** Read back after a reload, and dropped if the first thread shown is not part of it. */
  readonly restored?: true;
}

export type SessionPlace =
  | {
      readonly side: PaneSide;
      /** Absent for the edge of the whole split view. */
      readonly target?: string;
    }
  /** Takes the place of a session, as one more does in a full split view. */
  | { readonly side: "over"; readonly target: string };

// shortcut: four sessions fill a laptop screen and each is a whole chat in memory, raise it for bigger ones.
export const MAX_SESSIONS = 4;
const STORAGE_KEY = "t3code:session-split";

export const slotOf = (split: SessionSplit, target: ThreadRouteTarget) =>
  split.slots.find((slot) => threadRouteTargetKey(slot.target) === threadRouteTargetKey(target));

/** `split` once the route shows `target`: its session gets focus, or the focused one changes to it. */
export function followRoute(split: SessionSplit | null, target: ThreadRouteTarget): SessionSplit {
  const open = split ? slotOf(split, target) : undefined;
  if (!split || (split.restored && !open)) {
    return { slots: [{ id: "1", target }], layout: "1", focusedId: "1" };
  }
  const { left, restored, ...rest } = split;
  if (!open && left === threadRouteTargetKey(target)) return split;
  if (!open) return retarget(rest, split.focusedId, target);
  return open.id === split.focusedId && !left && !restored
    ? split
    : { ...rest, focusedId: open.id };
}

export const retarget = (
  split: SessionSplit,
  id: string,
  target: ThreadRouteTarget,
): SessionSplit => ({
  ...split,
  slots: split.slots.map((slot) => (slot.id === id ? { id, target } : slot)),
});

/** Puts a session at `place`, a new one unless it is already open. The route gives it focus. */
export function placeSession(
  split: SessionSplit,
  target: ThreadRouteTarget,
  place: SessionPlace,
): SessionSplit {
  const { expanded: _expanded, ...rest } = split;
  if (place.side === "over") return retarget(split, place.target, target);
  const open = slotOf(split, target);
  if (!open && split.slots.length >= MAX_SESSIONS) return split;
  const slot = open ?? {
    id: String(Math.max(...split.slots.map(({ id }) => Number(id))) + 1),
    target,
  };
  return {
    ...rest,
    slots: open ? split.slots : [...split.slots, slot],
    layout: placePane(split.layout, slot.id, place.side, place.target),
  };
}

/** The last session stays. Focus goes to a neighbor of the one that left. */
export function removeSession(split: SessionSplit, id: string): SessionSplit {
  const layout = removePane(split.layout, id);
  if (layout === undefined || !split.slots.some((slot) => slot.id === id)) return split;
  const { expanded: _expanded, ...rest } = split;
  const slots = split.slots.filter((slot) => slot.id !== id);
  if (split.focusedId !== id) return { ...rest, slots, layout };
  const order = paneIdsOf(split.layout);
  const index = order.indexOf(id);
  return {
    ...rest,
    slots,
    layout,
    focusedId: order[index - 1] ?? order[index + 1]!,
    left: threadRouteTargetKey(sessionTarget(split, id)!)!,
  };
}

export const sessionTarget = (split: SessionSplit, id: string) =>
  split.slots.find((slot) => slot.id === id)?.target;

export function decodeSessionSplit(value: unknown): SessionSplit | null {
  if (!value || typeof value !== "object") return null;
  const { slots: saved, layout: savedLayout, focusedId } = value as Record<string, unknown>;
  const layout = readPaneNode(savedLayout);
  if (!Array.isArray(saved) || layout === undefined) return null;
  const slots = saved.flatMap((entry: unknown): SessionSlot[] => {
    if (!entry || typeof entry !== "object") return [];
    const { id, target } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !/^\d+$/.test(id) || !target || typeof target !== "object") {
      return [];
    }
    const { threadRef, draftId } = target as Record<string, unknown>;
    const params = { ...(threadRef ?? { draftId }) } as Record<string, unknown>;
    if (Object.values(params).some((param) => typeof param !== "string")) return [];
    const resolved = resolveThreadRouteTarget(params as Record<string, string>);
    return resolved ? [{ id, target: resolved }] : [];
  });
  const ids = slots.map(({ id }) => id);
  return typeof focusedId === "string" &&
    ids.includes(focusedId) &&
    slots.length <= MAX_SESSIONS &&
    ids.toSorted().join() === paneIdsOf(layout).toSorted().join()
    ? { slots, layout, focusedId, restored: true }
    : null;
}

function readSaved(): SessionSplit | null {
  try {
    return decodeSessionSplit(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return null;
  }
}

export const useSessionSplitStore = create<{ readonly split: SessionSplit | null }>()(() => ({
  split: readSaved(),
}));

useSessionSplitStore.subscribe(({ split }) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(split));
  } catch {
    // Storage is full or blocked, so a reload shows one session.
  }
});

export const readSessionSplit = () => useSessionSplitStore.getState().split;

export const updateSessionSplit = (update: (split: SessionSplit) => SessionSplit) => {
  const { split } = useSessionSplitStore.getState();
  const next = split && update(split);
  if (next !== split) useSessionSplitStore.setState({ split: next });
  return next;
};

/** Whether the thread is one of several on screen. */
export const useIsSessionInSplit = (threadKey: string) =>
  useSessionSplitStore(
    ({ split }) =>
      split !== null &&
      split.slots.length > 1 &&
      split.slots.some(({ target }) => threadRouteTargetKey(target) === threadKey),
  );
