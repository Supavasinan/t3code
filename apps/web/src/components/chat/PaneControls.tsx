import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { GripHorizontalIcon, GripVerticalIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useResizeDrag } from "../../hooks/useResizeDrag";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import {
  selectThreadRightPanelState,
  shownPaneIds,
  useRightPanelStore,
} from "../../rightPanelStore";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  besideChat,
  CHAT_PANE,
  cornerRect,
  defaultLayout,
  findPaneDrop,
  hasPane,
  moveFloating,
  movePane,
  nearestCorner,
  PANE_CORNERS,
  type PaneCorner,
  type PaneDivider,
  type PaneNode,
  type PaneRect,
  type PaneSide,
  splitVariable,
} from "./paneLayout";

const DRAG_START_PX = 5;
const MIN_PANE_PX = 160;
const KEY_STEP_PX = 24;
const FloatSize = Schema.Struct({ width: Schema.Number, height: Schema.Number });
const DEFAULT_FLOAT: typeof FloatSize.Type = { width: 360, height: 260 };
const MIN_FLOAT = { width: 240, height: 140 };

const workspaceOf = (element: HTMLElement) => element.closest<HTMLElement>("[data-pane-workspace]");

const topBarHeight = (workspace: HTMLElement) =>
  workspace.querySelector<HTMLElement>("[data-chat-header]")?.offsetHeight ?? 0;

function measurePanes(workspace: HTMLElement) {
  const { left, top, width, height } = workspace.getBoundingClientRect();
  const topBar = topBarHeight(workspace);
  const panes = new Map<string, PaneRect>();
  for (const pane of workspace.querySelectorAll<HTMLElement>(
    "[data-pane-id]:not([data-pane-floating])",
  )) {
    panes.set(pane.dataset.paneId!, pane.getBoundingClientRect());
  }
  return { area: { left, top: top + topBar, width, height: height - topBar }, panes };
}

const panelStateOf = (threadRef: ScopedThreadRef) =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, threadRef);

/** The layout on screen with the chat in it, also while the panel is still beside the chat. */
function wholeLayout(threadRef: ScopedThreadRef, workspace: HTMLElement): PaneNode {
  const state = panelStateOf(threadRef);
  if (state.layout !== undefined && hasPane(state.layout, CHAT_PANE)) return state.layout;
  const wide = workspace.querySelector("[data-pane-wide]") !== null;
  const panel = state.layout ?? defaultLayout(shownPaneIds(state), wide);
  if (panel === undefined) return CHAT_PANE;
  const { area, panes } = measurePanes(workspace);
  const chatShare = (panes.get(CHAT_PANE)?.width ?? 0) / area.width;
  return besideChat(panel, Math.min(0.85, Math.max(0.15, chatShare)));
}

export function minimizePane(threadRef: ScopedThreadRef, paneId: string, handle: HTMLElement) {
  const workspace = workspaceOf(handle);
  if (!workspace) return;
  const { floating = {} } = panelStateOf(threadRef);
  const taken = Object.values(floating);
  const corner = PANE_CORNERS.find((candidate) => !taken.includes(candidate)) ?? PANE_CORNERS[0];
  useRightPanelStore
    .getState()
    .setPaneLayout(threadRef, wholeLayout(threadRef, workspace), { ...floating, [paneId]: corner });
}

export function expandPane(threadRef: ScopedThreadRef, paneId: string) {
  const { layout, floating } = panelStateOf(threadRef);
  const { [paneId]: _corner, ...rest } = floating ?? {};
  useRightPanelStore.getState().setPaneLayout(threadRef, layout, rest);
}

/** Takes a pane out of the split view and keeps its tab; the only one hides the panel. */
export function closePane(threadRef: ScopedThreadRef, paneId: string) {
  const { setPanes, close } = useRightPanelStore.getState();
  const rest = shownPaneIds(panelStateOf(threadRef)).filter((id) => id !== paneId);
  if (rest.length > 0) setPanes(threadRef, rest);
  else close(threadRef);
}

/** Follows a press once it becomes a drag. Escape or a lost pointer ends it without a drop. */
export function trackDrag(
  press: ReactPointerEvent<HTMLElement>,
  session: {
    readonly start: () => void;
    readonly move: (point: { x: number; y: number }) => void;
    readonly drop: () => void;
    readonly end: () => void;
  },
) {
  const { currentTarget: handle, pointerId, clientX, clientY } = press;
  const page = handle.ownerDocument.documentElement;
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  let dragging = false;
  const finish = (dropped: boolean) => {
    if (listeners.signal.aborted) return;
    listeners.abort();
    if (!dragging) return;
    page.removeAttribute("data-pane-dragging");
    if (dropped) session.drop();
    session.end();
  };
  window.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerId !== pointerId) return;
      if (!dragging) {
        if (Math.hypot(event.clientX - clientX, event.clientY - clientY) < DRAG_START_PX) return;
        dragging = true;
        handle.setPointerCapture(pointerId);
        // Embedded pages take the pointer from this document, so index.css lets the drag through.
        page.setAttribute("data-pane-dragging", "");
        session.start();
      }
      session.move({ x: event.clientX, y: event.clientY });
    },
    options,
  );
  const end = (dropped: boolean) => (event: PointerEvent) => {
    if (event.pointerId === pointerId) finish(dropped);
  };
  window.addEventListener("pointerup", end(true), options);
  window.addEventListener("pointercancel", end(false), options);
  window.addEventListener("lostpointercapture", end(false), options);
  window.addEventListener("blur", () => finish(false), { signal: listeners.signal });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || !dragging) return;
      // Escape also stops the agent.
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    },
    options,
  );
}

type PaneAction = PaneSide | "minimize" | "expand" | "reset";

/** Dragging a pane to another place, and the same moves as a menu for a click or the keyboard. */
function usePaneMove(threadRef: ScopedThreadRef, paneId: string) {
  const gt = useGT();
  const [preview, setPreview] = useState<PaneRect | null>(null);
  const dragged = useRef(false);
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    dragged.current = false;
    const workspace = workspaceOf(event.currentTarget);
    const control = (event.target as Element).closest("button");
    if (event.button !== 0 || !workspace || (control && !("paneGrip" in control.dataset))) return;
    const { setPaneLayout } = useRightPanelStore.getState();
    let measured = measurePanes(workspace);
    let drop: (() => void) | null = null;
    trackDrag(event, {
      start: () => {
        dragged.current = true;
        measured = measurePanes(workspace);
      },
      move: (point) => {
        const { layout, floating } = panelStateOf(threadRef);
        const chat = measured.panes.get(CHAT_PANE);
        const pane = workspace.querySelector(`[data-pane-id="${CSS.escape(paneId)}"]`);
        if (floating?.[paneId] && chat && pane) {
          const corner = nearestCorner(point, chat);
          const bottom = getComputedStyle(workspace).getPropertyValue("--pane-float-bottom");
          setPreview(
            cornerRect(chat, corner, pane.getBoundingClientRect(), Number.parseFloat(bottom) || 0),
          );
          drop = () => setPaneLayout(threadRef, layout, moveFloating(floating, paneId, corner));
          return;
        }
        const target = findPaneDrop(point, measured.area, measured.panes, paneId);
        setPreview(target?.rect ?? null);
        drop =
          target &&
          (() =>
            setPaneLayout(
              threadRef,
              movePane(wholeLayout(threadRef, workspace), paneId, target.side, target.target),
              floating,
            ));
      },
      drop: () => drop?.(),
      end: () => setPreview(null),
    });
  };
  const showMenu = async (event: ReactMouseEvent<HTMLElement>) => {
    // The click that ends a drag; a click from the keyboard has no detail.
    if (event.detail !== 0 && dragged.current) return;
    const handle = event.currentTarget;
    const workspace = workspaceOf(handle);
    const api = readLocalApi();
    if (!api || !workspace) return;
    const { left, bottom } = handle.getBoundingClientRect();
    const { layout, floating } = panelStateOf(threadRef);
    const action = await api.contextMenu.show<PaneAction>(
      [
        ...(floating?.[paneId]
          ? [{ id: "expand" as const, label: gt`Expand` }]
          : [
              { id: "left" as const, label: gt`Move left` },
              { id: "right" as const, label: gt`Move right` },
              { id: "top" as const, label: gt`Move to the top` },
              { id: "bottom" as const, label: gt`Move to the bottom` },
              ...(paneId === CHAT_PANE
                ? []
                : [{ id: "minimize" as const, label: gt`Minimize to a corner` }]),
            ]),
        {
          id: "reset",
          label: gt`Reset layout`,
          disabled: layout === undefined && floating === undefined,
          separatorBefore: true,
        },
      ],
      { x: left, y: bottom },
    );
    const { setPaneLayout } = useRightPanelStore.getState();
    if (action === null) return;
    if (action === "reset") setPaneLayout(threadRef);
    else if (action === "expand") expandPane(threadRef, paneId);
    else if (action === "minimize") minimizePane(threadRef, paneId, handle);
    else
      setPaneLayout(
        threadRef,
        movePane(wholeLayout(threadRef, workspace), paneId, action),
        floating,
      );
  };
  return {
    onPointerDown,
    showMenu: (event: ReactMouseEvent<HTMLElement>) => void showMenu(event),
    preview: preview
      ? createPortal(
          <div
            aria-hidden
            data-pane-drop-preview
            className="pointer-events-none fixed z-50 rounded-lg bg-primary/15 ring-2 ring-primary/70 ring-inset"
            style={{ ...preview }}
          />,
          document.body,
        )
      : null,
  };
}

/** A pane's title bar. Dragging it moves the pane. */
export function PaneHeader({
  threadRef,
  paneId,
  title,
  focused,
  children,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly paneId: string;
  readonly title: string;
  readonly focused: boolean;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const { onPointerDown, showMenu, preview } = usePaneMove(threadRef, paneId);
  return (
    <header
      className="flex h-7 shrink-0 cursor-grab touch-none items-center gap-1 border-b border-border/60 px-1 text-xs select-none"
      onPointerDown={onPointerDown}
    >
      <Button
        aria-label={gt`Move ${{ title }}`}
        aria-haspopup="menu"
        data-pane-grip
        size="icon-xs"
        variant="ghost-muted"
        onClick={showMenu}
      >
        <GripVerticalIcon className="size-3" />
      </Button>
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          focused ? "font-medium text-foreground" : "text-muted-foreground",
        )}
      >
        {title}
      </span>
      {children}
      {preview}
    </header>
  );
}

/** Moves the panel while it has no pane headers. */
export function PanelGrip(props: { readonly threadRef: ScopedThreadRef; readonly paneId: string }) {
  const gt = useGT();
  const { onPointerDown, showMenu, preview } = usePaneMove(props.threadRef, props.paneId);
  return (
    <>
      <SharedTooltipTrigger
        render={
          <span className="inline-flex shrink-0 cursor-grab touch-none [-webkit-app-region:no-drag]">
            <Button
              aria-label={gt`Move panel`}
              aria-haspopup="menu"
              data-pane-grip
              size="icon-xs"
              variant="ghost-muted"
              onPointerDown={onPointerDown}
              onClick={showMenu}
            >
              <GripVerticalIcon className="size-3.5" />
            </Button>
          </span>
        }
        label={gt`Drag to move the panel, click for more`}
        side="bottom"
      />
      {preview}
    </>
  );
}

/** Moves the chat while it is in its usual place, where it has no pane header. */
export function ChatGrip({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const { onPointerDown, showMenu, preview } = usePaneMove(threadRef, CHAT_PANE);
  return (
    <>
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-label={gt`Move chat`}
            aria-haspopup="menu"
            data-pane-grip
            className="absolute top-0 left-1/2 z-20 flex h-4 w-12 -translate-x-1/2 cursor-grab touch-none items-center justify-center rounded-b-md text-muted-foreground opacity-40 outline-none transition-opacity duration-150 hover:bg-accent hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onPointerDown={onPointerDown}
            onClick={showMenu}
          >
            <GripHorizontalIcon className="size-3.5" />
          </button>
        }
        label={gt`Drag to move the chat, click for more`}
        side="bottom"
      />
      {preview}
    </>
  );
}

/** Marks a session that does not have focus while it is shown with another one. */
export function SessionDim({ shown }: { readonly shown: boolean }) {
  return (
    <div
      aria-hidden
      data-session-dimmed={shown ? "" : undefined}
      className={cn(
        "pointer-events-none absolute inset-0 z-30 bg-background/40 transition-opacity duration-200 ease-out motion-reduce:transition-none",
        !shown && "opacity-0",
      )}
    />
  );
}

export function PaneDividers({
  dividers,
  onRatio,
}: {
  readonly dividers: ReadonlyArray<PaneDivider>;
  readonly onRatio: (path: string, ratio: number) => void;
}) {
  return dividers.map((divider) => (
    <PaneDividerHandle
      key={`${divider.axis}${divider.path}`}
      divider={divider}
      onRatio={(ratio) => onRatio(divider.path, ratio)}
    />
  ));
}

function PaneDividerHandle({
  divider: { path, axis, ratio, share, style },
  onRatio,
}: {
  readonly divider: PaneDivider;
  readonly onRatio: (ratio: number) => void;
}) {
  const gt = useGT();
  const row = axis === "row";
  const measure = (handle: HTMLElement) => {
    // The box the panes are placed in: the panel, or the whole workspace under its top bar.
    const box = handle.offsetParent as HTMLElement;
    const height = box.clientHeight - ("paneWorkspace" in box.dataset ? topBarHeight(box) : 0);
    const total = (row ? box.clientWidth : height) * share;
    const min = Math.min(MIN_PANE_PX, total / 2);
    return { box, total, min, max: total - min };
  };
  const {
    cancel: _cancel,
    refresh: _refresh,
    ...handlers
  } = useResizeDrag<HTMLDivElement>((event) => {
    const { box, total, min, max } = measure(event.currentTarget);
    if (total <= 0) return null;
    const show = (next: number) => {
      box.style.setProperty(splitVariable(path), String(next));
      // A minimized web page moves with the chat without changing size, which its host cannot see.
      if (box.querySelector("[data-pane-floating]")) window.dispatchEvent(new Event("resize"));
    };
    return {
      axis: row ? "x" : "y",
      edge: "right",
      width: total * ratio,
      bounds: { min, max },
      // Panes follow through the variable, so a drag renders no React.
      resize: (size) => {
        show(size / total);
        return size;
      },
      cleanup: (committed) => {
        if (!committed) show(ratio);
      },
      finish: (size, moved) => {
        if (moved) onRatio(size / total);
      },
    };
  });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const [back, forward] = row ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    if (event.key !== back && event.key !== forward) return;
    event.preventDefault();
    const { total, min, max } = measure(event.currentTarget);
    if (total <= 0) return;
    const size = total * ratio + (event.key === back ? -KEY_STEP_PX : KEY_STEP_PX);
    onRatio(Math.min(max, Math.max(min, size)) / total);
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={gt`Resize panels`}
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(ratio * 100)}
      className={cn(
        // The grab area is wider than a line between two sessions.
        "group absolute touch-none outline-none select-none before:absolute",
        row
          ? "cursor-col-resize before:-inset-x-0.5 before:inset-y-0"
          : "cursor-row-resize before:inset-x-0 before:-inset-y-0.5",
      )}
      style={style}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onRatio(0.5)}
      {...handlers}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute bg-border transition-colors duration-150 group-hover:bg-primary/60 group-focus-visible:bg-primary group-active:bg-primary",
          row
            ? "inset-y-0 left-1/2 w-px -translate-x-1/2"
            : "inset-x-0 top-1/2 h-px -translate-y-1/2",
        )}
      />
    </div>
  );
}

const floatVariables = ({ width, height }: typeof FloatSize.Type) => ({
  "--pane-float-width": `${width}px`,
  "--pane-float-height": `${height}px`,
});

/** The size minimized panes share, and the handle that changes it. */
export function useFloatingSize() {
  const [size, setSize] = useLocalStorage("t3code:floating-pane-size", DEFAULT_FLOAT, FloatSize);
  return { style: floatVariables(size), size, setSize };
}

export function FloatingPaneResizer({
  corner,
  size,
  setSize,
}: Pick<ReturnType<typeof useFloatingSize>, "size" | "setSize"> & { readonly corner: PaneCorner }) {
  const right = corner.endsWith("right");
  const bottom = corner.startsWith("bottom");
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const pane = event.currentTarget.closest<HTMLElement>("[data-pane-id]");
    if (event.button !== 0 || !pane) return;
    const rect = pane.getBoundingClientRect();
    let next = size;
    let saved = false;
    const show = (shown: typeof size) => {
      for (const [name, value] of Object.entries(floatVariables(shown))) {
        pane.style.setProperty(name, value);
      }
    };
    trackDrag(event, {
      start: () => {},
      move: ({ x, y }) => {
        next = {
          width: Math.max(MIN_FLOAT.width, Math.round(right ? rect.right - x : x - rect.left)),
          height: Math.max(MIN_FLOAT.height, Math.round(bottom ? rect.bottom - y : y - rect.top)),
        };
        show(next);
      },
      drop: () => {
        saved = true;
        setSize(next);
      },
      end: () => {
        if (!saved) show(size);
      },
    });
  };
  return (
    <div
      aria-hidden
      data-pane-float-resizer
      className={cn(
        "absolute z-10 size-4 touch-none select-none",
        right ? "-left-1.5" : "-right-1.5",
        bottom ? "-top-1.5" : "-bottom-1.5",
        right === bottom ? "cursor-nwse-resize" : "cursor-nesw-resize",
      )}
      onPointerDown={onPointerDown}
    />
  );
}
