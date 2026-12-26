/** Where the panes of a split view go: one pane by id, or two parts sharing the space. */
export type PaneNode = string | PaneSplit;

export interface PaneSplit {
  readonly axis: "row" | "column";
  /** The first part's share, between 0 and 1. */
  readonly ratio: number;
  readonly first: PaneNode;
  readonly second: PaneNode;
}

export type PaneSide = "left" | "right" | "top" | "bottom";
/** In the order a minimized pane looks for a free one. */
export const PANE_CORNERS = ["bottom-right", "top-right", "bottom-left", "top-left"] as const;
export type PaneCorner = (typeof PANE_CORNERS)[number];
export type FloatingPanes = Readonly<Record<string, PaneCorner>>;

export interface PaneRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The chat's place in a free layout. Without it a layout only arranges the panel beside the chat. */
export const CHAT_PANE = "chat";
const PANE_GAP_PX = 6;
const FLOAT_MARGIN_PX = 12;
const LAYOUT_EDGE_PX = 24;

/** Replaces each pane by what `map` returns; undefined gives its space to its neighbor. */
function mapPanes(node: PaneNode, map: (id: string) => PaneNode | undefined): PaneNode | undefined {
  if (typeof node === "string") return map(node);
  const first = mapPanes(node.first, map);
  const second = mapPanes(node.second, map);
  if (first === undefined) return second;
  if (second === undefined) return first;
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

export function hasPane(node: PaneNode | undefined, id: string): boolean {
  if (node === undefined || typeof node === "string") return node === id;
  return hasPane(node.first, id) || hasPane(node.second, id);
}

export const besideChat = (layout: PaneNode, ratio = 0.5): PaneSplit => ({
  axis: "row",
  ratio,
  first: CHAT_PANE,
  second: layout,
});

const stack = (ids: ReadonlyArray<string>): PaneNode | undefined =>
  ids.reduceRight<PaneNode | undefined>(
    (rest, id, index) =>
      rest === undefined
        ? id
        : { axis: "column", ratio: 1 / (ids.length - index), first: id, second: rest },
    undefined,
  );

/** Side by side where the panel is `wide`, with an odd first pane the height of two; else stacked. */
export function defaultLayout(ids: ReadonlyArray<string>, wide: boolean): PaneNode | undefined {
  const odd = ids.length % 2 === 1;
  const first = stack(ids.filter((_, index) => (odd ? index === 0 : index % 2 === 0)));
  const second = stack(ids.filter((_, index) => (odd ? index > 0 : index % 2 === 1)));
  return wide && first !== undefined && second !== undefined
    ? { axis: "row", ratio: 0.5, first, second }
    : stack(ids);
}

function splitLast(
  node: PaneNode,
  id: string,
  axis: PaneSplit["axis"] = node === CHAT_PANE ? "row" : "column",
): PaneNode {
  if (typeof node === "string") return { axis, ratio: 0.5, first: node, second: id };
  const across = node.axis === "row" ? "column" : "row";
  return node.second === CHAT_PANE
    ? { ...node, first: splitLast(node.first, id, across) }
    : { ...node, second: splitLast(node.second, id, across) };
}

/** `layout` with exactly the panes `ids`. A new pane takes the place of one that left. */
export function fitLayout(
  layout: PaneNode,
  ids: ReadonlyArray<string>,
  wide = false,
): PaneNode | undefined {
  const added = ids.filter((id) => id !== CHAT_PANE && !hasPane(layout, id));
  const kept = mapPanes(layout, (id) =>
    ids.includes(id) ? id : id === CHAT_PANE ? undefined : added.shift(),
  );
  if (kept === undefined) return defaultLayout(ids, wide);
  const panes = added.reduce<PaneNode>((node, id) => splitLast(node, id), kept);
  return ids.includes(CHAT_PANE) && !hasPane(panes, CHAT_PANE) ? besideChat(panes) : panes;
}

/** Puts `id` on `side` of the pane `target`, or of the whole layout. */
export function movePane(layout: PaneNode, id: string, side: PaneSide, target?: string): PaneNode {
  const rest = mapPanes(layout, (leaf) => (leaf === id ? undefined : leaf));
  if (rest === undefined || target === id) return layout;
  const place = (node: PaneNode): PaneNode => ({
    axis: side === "left" || side === "right" ? "row" : "column",
    ratio: 0.5,
    ...(side === "left" || side === "top"
      ? { first: id, second: node }
      : { first: node, second: id }),
  });
  return target === undefined
    ? place(rest)
    : (mapPanes(rest, (leaf) => (leaf === target ? place(leaf) : leaf)) ?? layout);
}

/** Gives the panes in one row or column with `id` equal shares, `id` itself none when it leaves. */
function evenAround(node: PaneNode, id: string, leaving = false): PaneNode {
  if (typeof node === "string") return node;
  const { axis } = node;
  const line = (part: PaneNode): ReadonlyArray<PaneNode> =>
    typeof part === "string" || part.axis !== axis
      ? [part]
      : [...line(part.first), ...line(part.second)];
  const count = (part: PaneNode) => line(part).filter((entry) => !(leaving && entry === id)).length;
  const even = (part: PaneNode): PaneNode =>
    typeof part === "string" || part.axis !== axis
      ? part
      : {
          ...part,
          ratio: count(part.first) / count(part),
          first: even(part.first),
          second: even(part.second),
        };
  return line(node).includes(id)
    ? even(node)
    : {
        ...node,
        first: evenAround(node.first, id, leaving),
        second: evenAround(node.second, id, leaving),
      };
}

/** `layout` without `id`; the panes it stood in line with share its space. */
export const removePane = (layout: PaneNode, id: string): PaneNode | undefined =>
  mapPanes(evenAround(layout, id, true), (leaf) => (leaf === id ? undefined : leaf));

/** Puts `id` on `side` of the pane `target`, or of the whole layout, in line with equal shares. */
export const placePane = (
  layout: PaneNode,
  id: string,
  side: PaneSide,
  target?: string,
): PaneNode =>
  target === id ? layout : evenAround(movePane(removePane(layout, id) ?? id, id, side, target), id);

export const paneIdsOf = (node: PaneNode): ReadonlyArray<string> =>
  typeof node === "string" ? [node] : [...paneIdsOf(node.first), ...paneIdsOf(node.second)];

/** Where `layout` puts `id` in `area`. */
export function paneRect(layout: PaneNode, id: string, area: PaneRect): PaneRect | undefined {
  if (typeof layout === "string") return layout === id ? area : undefined;
  const [start, size] =
    layout.axis === "row" ? (["left", "width"] as const) : (["top", "height"] as const);
  const first = area[size] * layout.ratio;
  return (
    paneRect(layout.first, id, { ...area, [size]: first }) ??
    paneRect(layout.second, id, {
      ...area,
      [start]: area[start] + first,
      [size]: area[size] - first,
    })
  );
}

/** `path` names a split by the turns that lead to it: 0 for a first part, 1 for a second. */
export function withRatio(layout: PaneNode, path: string, ratio: number): PaneNode {
  if (typeof layout === "string") return layout;
  if (path === "") return { ...layout, ratio };
  const part = path.startsWith("0") ? "first" : "second";
  return { ...layout, [part]: withRatio(layout[part], path.slice(1), ratio) };
}

export function readPaneNode(value: unknown): PaneNode | undefined {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return undefined;
  const { axis, ratio, ...parts } = value as Record<string, unknown>;
  const first = readPaneNode(parts.first);
  const second = readPaneNode(parts.second);
  return (axis === "row" || axis === "column") &&
    typeof ratio === "number" &&
    ratio > 0 &&
    ratio < 1 &&
    first !== undefined &&
    second !== undefined
    ? { axis, ratio, first, second }
    : undefined;
}

export const isPaneCorner = (value: unknown): value is PaneCorner =>
  (PANE_CORNERS as ReadonlyArray<unknown>).includes(value);

/** Fractions of the layout as CSS factors, and the pixels each side leaves for a divider. */
interface PaneBox {
  readonly x: string;
  readonly y: string;
  readonly width: string;
  readonly height: string;
  readonly gaps: Readonly<Record<PaneSide, number>>;
}

export interface PaneDivider {
  readonly path: string;
  readonly axis: PaneSplit["axis"];
  readonly ratio: number;
  /** The part of the whole layout, along `axis`, that the split's two parts share. */
  readonly share: number;
  readonly style: PaneStyle;
}

type PaneStyle = Readonly<Record<"left" | "top" | "width" | "height", string>>;

// A free layout starts under the top bar.
const TOP = "var(--pane-top, 0px)";
const across = (factor: string) => `100% * ${factor}`;
const down = (factor: string) => `(100% - ${TOP}) * ${factor}`;

export const splitVariable = (path: string) => `--pane-split${path}`;

const boxStyle = ({ x, y, width, height, gaps }: PaneBox): PaneStyle => ({
  left: `calc(${across(x)} + ${gaps.left}px)`,
  top: `calc(${TOP} + ${down(y)} + ${gaps.top}px)`,
  width: `calc(${across(width)} - ${gaps.left + gaps.right}px)`,
  height: `calc(${down(height)} - ${gaps.top + gaps.bottom}px)`,
});

/** Places a minimized pane in a corner of the chat, clear of the message box. */
function cornerStyle(chat: PaneBox, corner: PaneCorner): PaneStyle {
  const bottom = "var(--pane-float-bottom, 0px)";
  const { gaps } = chat;
  const width = `min(var(--pane-float-width), ${across(chat.width)} - ${FLOAT_MARGIN_PX * 2 + gaps.left + gaps.right}px)`;
  const height = `min(var(--pane-float-height), ${down(chat.height)} - ${bottom} - ${FLOAT_MARGIN_PX * 2 + gaps.top + gaps.bottom}px)`;
  return {
    width: `calc(${width})`,
    height: `calc(${height})`,
    left: corner.endsWith("left")
      ? `calc(${across(chat.x)} + ${gaps.left + FLOAT_MARGIN_PX}px)`
      : `calc(${across(`(${chat.x} + ${chat.width})`)} - ${gaps.right + FLOAT_MARGIN_PX}px - ${width})`,
    top: corner.startsWith("top")
      ? `calc(${TOP} + ${down(chat.y)} + ${gaps.top + FLOAT_MARGIN_PX}px)`
      : `calc(${TOP} + ${down(`(${chat.y} + ${chat.height})`)} - ${bottom} - ${gaps.bottom + FLOAT_MARGIN_PX}px - ${height})`,
  };
}

/**
 * Styles for `layout`'s panes and dividers in one positioned box. The shares are variables, so
 * dragging a divider moves its panes without a render.
 */
export function layOutPanes(
  layout: PaneNode,
  floating: FloatingPanes = {},
  gap: number = PANE_GAP_PX,
) {
  const boxes = new Map<string, PaneBox>();
  const dividers: PaneDivider[] = [];
  const variables: Record<string, number> = {};
  const visit = (
    node: PaneNode,
    box: PaneBox,
    path: string,
    share: { row: number; column: number },
  ) => {
    if (typeof node === "string") {
      boxes.set(node, box);
      return;
    }
    const { axis, ratio } = node;
    const row = axis === "row";
    const [start, size] = row ? (["x", "width"] as const) : (["y", "height"] as const);
    const part = `var(${splitVariable(path)})`;
    const boundary = `(${box[start]} + ${box[size]} * ${part})`;
    const half = gap / 2;
    const [before, after] = row ? (["left", "right"] as const) : (["top", "bottom"] as const);
    variables[splitVariable(path)] = ratio;
    dividers.push({
      path,
      axis,
      ratio,
      share: share[axis],
      style: {
        ...boxStyle(box),
        ...(row
          ? { left: `calc(${across(boundary)} - ${half}px)`, width: `${gap}px` }
          : { top: `calc(${TOP} + ${down(boundary)} - ${half}px)`, height: `${gap}px` }),
      },
    });
    visit(
      node.first,
      { ...box, [size]: `${box[size]} * ${part}`, gaps: { ...box.gaps, [after]: half } },
      `${path}0`,
      { ...share, [axis]: share[axis] * ratio },
    );
    visit(
      node.second,
      {
        ...box,
        [start]: boundary,
        [size]: `${box[size]} * (1 - ${part})`,
        gaps: { ...box.gaps, [before]: half },
      },
      `${path}1`,
      { ...share, [axis]: share[axis] * (1 - ratio) },
    );
  };
  const whole = { x: "0", y: "0", width: "1", height: "1" };
  visit(layout, { ...whole, gaps: { left: 0, right: 0, top: 0, bottom: 0 } }, "", {
    row: 1,
    column: 1,
  });
  const chat = boxes.get(CHAT_PANE);
  return {
    dividers,
    variables,
    /** Whether the pane reaches this side of the whole layout. */
    isAtEdge: (id: string, side: PaneSide) => boxes.get(id)?.gaps[side] === 0,
    styleOf: (id: string): PaneStyle | undefined => {
      const box = boxes.get(id);
      const corner = floating[id];
      if (box) return boxStyle(box);
      return chat && corner ? cornerStyle(chat, corner) : undefined;
    },
  };
}

export interface PaneDrop {
  readonly side: PaneSide;
  /** Absent for the edge of the whole layout. */
  readonly target?: string;
  /** Where the pane would go. */
  readonly rect: PaneRect;
}

type Point = { readonly x: number; readonly y: number };

/** Each side's distance from the point, from 0 at that side to 1 at the opposite one. */
const nearestSide = (point: Point, { left, top, width, height }: PaneRect): PaneSide => {
  const x = (point.x - left) / width;
  const y = (point.y - top) / height;
  const distances: Record<PaneSide, number> = { left: x, right: 1 - x, top: y, bottom: 1 - y };
  return (["left", "right", "top", "bottom"] as const).reduce((nearest, side) =>
    distances[side] < distances[nearest] ? side : nearest,
  );
};

export const contains = ({ left, top, width, height }: PaneRect, { x, y }: Point) =>
  x >= left && x <= left + width && y >= top && y <= top + height;

const halfOf = ({ left, top, width, height }: PaneRect, side: PaneSide): PaneRect => {
  const row = side === "left" || side === "right";
  const half = row ? { width: width / 2, height } : { width, height: height / 2 };
  return {
    left: side === "right" ? left + width / 2 : left,
    top: side === "bottom" ? top + height / 2 : top,
    ...half,
  };
};

/** Where a pane dropped at `point` goes: beside the pane there, or along the layout's own edge. */
export function findPaneDrop(
  point: Point,
  area: PaneRect,
  panes: ReadonlyMap<string, PaneRect>,
  moving: string,
): PaneDrop | null {
  if (!contains(area, point)) return null;
  const inner = {
    left: area.left + LAYOUT_EDGE_PX,
    top: area.top + LAYOUT_EDGE_PX,
    width: area.width - LAYOUT_EDGE_PX * 2,
    height: area.height - LAYOUT_EDGE_PX * 2,
  };
  if (!contains(inner, point)) {
    const side = nearestSide(point, area);
    return { side, rect: halfOf(area, side) };
  }
  for (const [target, rect] of panes) {
    if (target === moving || !contains(rect, point)) continue;
    const side = nearestSide(point, rect);
    return { side, target, rect: halfOf(rect, side) };
  }
  return null;
}

export function nearestCorner({ x, y }: Point, chat: PaneRect): PaneCorner {
  const vertical = y < chat.top + chat.height / 2 ? "top" : "bottom";
  return `${vertical}-${x < chat.left + chat.width / 2 ? "left" : "right"}`;
}

/** Where a minimized pane of this size sits, as `cornerStyle` places it. */
export function cornerRect(
  chat: PaneRect,
  corner: PaneCorner,
  { width, height }: Pick<PaneRect, "width" | "height">,
  bottom: number,
): PaneRect {
  return {
    left: corner.endsWith("left")
      ? chat.left + FLOAT_MARGIN_PX
      : chat.left + chat.width - FLOAT_MARGIN_PX - width,
    top: corner.startsWith("top")
      ? chat.top + FLOAT_MARGIN_PX
      : chat.top + chat.height - bottom - FLOAT_MARGIN_PX - height,
    width,
    height,
  };
}

/** Moves `id` to `corner`. A pane already there takes the corner `id` leaves. */
export function moveFloating(floating: FloatingPanes, id: string, corner: PaneCorner) {
  const from = floating[id];
  return {
    ...Object.fromEntries(
      Object.entries(floating).map(([other, held]) => [
        other,
        held === corner && from ? from : held,
      ]),
    ),
    [id]: corner,
  };
}
