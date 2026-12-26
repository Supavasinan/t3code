import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { layOutPanes, paneRect } from "./components/chat/paneLayout";
import {
  decodeSessionSplit,
  followRoute,
  MAX_SESSIONS,
  placeSession,
  removeSession,
  type SessionSplit,
} from "./sessionSplitStore";
import type { ThreadRouteTarget } from "./threadRoutes";

const thread = (id: string): ThreadRouteTarget => ({
  kind: "server",
  threadRef: scopeThreadRef(EnvironmentId.make("here"), ThreadId.make(id)),
});
const area = { left: 0, top: 0, width: 1200, height: 800 };
const rects = ({ slots, layout }: SessionSplit) =>
  slots.map(({ id }) => {
    const { left, top, width, height } = paneRect(layout, id, area)!;
    return [left, top, width, height].map(Math.round);
  });
const shown = ({ slots }: SessionSplit) =>
  slots.map(({ target }) => (target.kind === "server" ? target.threadRef.threadId : ""));

const single = followRoute(null, thread("a"));
const pair = followRoute(
  placeSession(single, thread("b"), { side: "left", target: "1" }),
  thread("b"),
);

describe("sessions side by side", () => {
  it("places a session where it was dropped and shares its row equally", () => {
    expect(rects(pair)).toEqual([
      [600, 0, 600, 800],
      [0, 0, 600, 800],
    ]);
    const three = placeSession(pair, thread("c"), { side: "left", target: "1" });
    expect(rects(three)).toEqual([
      [800, 0, 400, 800],
      [0, 0, 400, 800],
      [400, 0, 400, 800],
    ]);
    const four = placeSession(three, thread("d"), { side: "bottom", target: "3" });
    expect(rects(four).slice(2)).toEqual([
      [400, 0, 400, 400],
      [400, 400, 400, 400],
    ]);
    expect(four.slots).toHaveLength(MAX_SESSIONS);
    expect(placeSession(four, thread("e"), { side: "right" })).toBe(four);
    // Full, so a fifth can only take the place of one of them.
    const swapped = placeSession(four, thread("e"), { side: "over", target: "3" });
    expect(shown(swapped)).toEqual(["a", "b", "e", "d"]);
    expect(swapped.layout).toBe(four.layout);
    // Closing evens out the row again.
    expect(rects(removeSession(removeSession(four, "3"), "4"))).toEqual(rects(pair));
    const { isAtEdge } = layOutPanes(four.layout);
    expect(isAtEdge("2", "left") && isAtEdge("4", "bottom") && isAtEdge("1", "right")).toBe(true);
    expect(isAtEdge("4", "top") || isAtEdge("3", "left")).toBe(false);
  });

  it("moves an open session instead of opening it twice", () => {
    const moved = placeSession(pair, thread("b"), { side: "bottom" });
    expect(shown(moved)).toEqual(["a", "b"]);
    expect(rects(moved)).toEqual([
      [0, 0, 1200, 400],
      [0, 400, 1200, 400],
    ]);
    expect(placeSession(pair, thread("b"), { side: "right", target: "2" }).layout).toBe(
      pair.layout,
    );
  });

  it("follows the route: focus an open session, else change the focused one", () => {
    expect(pair.focusedId).toBe("2");
    expect(followRoute(pair, thread("b"))).toBe(pair);
    expect(followRoute(pair, thread("a")).focusedId).toBe("1");
    expect(shown(followRoute(pair, thread("c")))).toEqual(["a", "c"]);
    // The route still names a closed session for a moment, which must not bring it back.
    const closed = removeSession(pair, "2");
    expect(closed.focusedId).toBe("1");
    expect(followRoute(closed, thread("b"))).toBe(closed);
    expect(followRoute(followRoute(closed, thread("a")), thread("b"))).toMatchObject({
      slots: [{ id: "1", target: thread("b") }],
    });
    expect(removeSession(single, "1")).toBe(single);
  });

  it("comes back after a reload only around a thread it shows", () => {
    const saved = decodeSessionSplit(JSON.parse(JSON.stringify(pair)));
    expect(followRoute(saved, thread("a"))).toEqual({ ...pair, focusedId: "1" });
    expect(shown(followRoute(saved, thread("z")))).toEqual(["z"]);
    expect(decodeSessionSplit({ ...pair, layout: "1" })).toBeNull();
    expect(decodeSessionSplit({ ...pair, slots: [{ id: "1", target: { threadRef: 4 } }] })).toBe(
      null,
    );
  });
});
