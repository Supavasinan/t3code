import { expect, it } from "vite-plus/test";

import {
  besideChat,
  CHAT_PANE,
  defaultLayout,
  findPaneDrop,
  fitLayout,
  movePane,
  moveFloating,
  readPaneNode,
  withRatio,
} from "./paneLayout";

const row = (first: unknown, second: unknown, ratio = 0.5) => ({
  axis: "row",
  ratio,
  first,
  second,
});
const column = (first: unknown, second: unknown, ratio = 0.5) => ({
  axis: "column",
  ratio,
  first,
  second,
});

it("arranges panes side by side where they fit and stacks them where they do not", () => {
  expect(defaultLayout(["a"], true)).toBe("a");
  expect(defaultLayout(["a", "b"], true)).toEqual(row("a", "b"));
  expect(defaultLayout(["a", "b", "c"], true)).toEqual(row("a", column("b", "c")));
  expect(defaultLayout(["a", "b", "c", "d"], true)).toEqual(
    row(column("a", "c"), column("b", "d")),
  );
  expect(defaultLayout(["a", "b", "c"], false)).toEqual(column("a", column("b", "c"), 1 / 3));
});

it("keeps every other pane in place as panes open, close and change tabs", () => {
  const layout = fitLayout(besideChat("a", 0.6), [CHAT_PANE, "a", "b"])!;
  expect(layout).toEqual(row("chat", column("a", "b"), 0.6));
  // Another tab takes over the pane that showed `a`.
  expect(fitLayout(layout, [CHAT_PANE, "c", "b"])).toEqual(row("chat", column("c", "b"), 0.6));
  expect(fitLayout(layout, [CHAT_PANE, "b"])).toEqual(row("chat", "b", 0.6));
  expect(fitLayout(layout, ["a", "b"])).toEqual(column("a", "b"));
  // The chat is never the pane that shrinks for a new one.
  expect(fitLayout(movePane(layout, CHAT_PANE, "right"), [CHAT_PANE, "a", "b", "c"])).toEqual(
    row(column("a", row("b", "c")), "chat"),
  );
});

it("moves a pane beside another one or to an edge of the layout", () => {
  const layout = movePane(besideChat("a"), "a", "bottom");
  expect(layout).toEqual(column("chat", "a"));
  const three = fitLayout(besideChat("a"), [CHAT_PANE, "a", "b"])!;
  expect(movePane(three, "b", "left", CHAT_PANE)).toEqual(row(row("b", "chat"), "a"));
  expect(movePane(three, "a", "left", "a")).toBe(three);
  expect(movePane("a", "a", "left")).toBe("a");
  expect(withRatio(three, "1", 0.25)).toEqual(row("chat", column("a", "b", 0.25)));
});

it("drops beside the pane under the pointer, or along the edge near the layout's own", () => {
  const area = { left: 0, top: 40, width: 1000, height: 600 };
  const panes = new Map([
    ["chat", { left: 0, top: 40, width: 500, height: 600 }],
    ["a", { left: 500, top: 40, width: 500, height: 600 }],
  ]);
  const drop = (x: number, y: number) => findPaneDrop({ x, y }, area, panes, "a");
  expect(drop(250, 600)).toMatchObject({ side: "bottom", target: "chat" });
  expect(drop(100, 300)).toMatchObject({
    side: "left",
    target: "chat",
    rect: { left: 0, top: 40, width: 250, height: 600 },
  });
  expect(drop(700, 635)).toEqual({
    side: "bottom",
    rect: { left: 0, top: 340, width: 1000, height: 300 },
  });
  expect(drop(700, 300)).toBeNull();
  expect(drop(250, 20)).toBeNull();
});

it("swaps minimized panes that meet in a corner and rejects a damaged saved layout", () => {
  expect(moveFloating({ a: "bottom-right", b: "top-right" }, "a", "top-right")).toEqual({
    a: "top-right",
    b: "bottom-right",
  });
  expect(readPaneNode(row("chat", column("a", "b")))).toEqual(row("chat", column("a", "b")));
  expect(readPaneNode(row("chat", null))).toBeUndefined();
  expect(readPaneNode(row("chat", "a", 1))).toBeUndefined();
});
