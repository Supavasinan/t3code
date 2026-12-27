import { SidebarPointerSensor } from "../Sidebar.pointer";
import type { ThreadContextDropRef } from "./threadContextDrop.logic";
import {
  dropThreadContext,
  endThreadContextDrag,
  moveThreadContextDrag,
} from "./threadContextDrag";

/**
 * Lets a press on something that names a thread drag it into the split view or a message box.
 * The document owns the drag, so it goes on when what was pressed unmounts.
 */
export function startThreadDrag(
  event: PointerEvent,
  thread: ThreadContextDropRef & { readonly title: string },
  options: {
    readonly onStart?: () => void;
    /** What was pressed. A click whose pointer slips stays on it, and opens nothing beside. */
    readonly from?: Element;
    readonly onDropped?: () => void;
  } = {},
) {
  if (!event.isPrimary || event.button !== 0 || event.pointerType === "touch") return;
  const { title } = thread;
  const home = options.from?.getBoundingClientRect();
  const isHome = ({ x, y }: { readonly x: number; readonly y: number }) =>
    home !== undefined && x >= home.left && x <= home.right && y >= home.top && y <= home.bottom;
  return new SidebarPointerSensor({
    event,
    active: `${thread.environmentId}:${thread.threadId}`,
    options: {
      distance: 6,
      onAttach: () => {},
      onFinish: endThreadContextDrag,
      onDrop: (point) => {
        const dropped = !isHome(point) && dropThreadContext(point, [thread]);
        if (dropped) options.onDropped?.();
        return dropped;
      },
    },
    onStart: () => options.onStart?.(),
    onMove: (point) =>
      isHome(point)
        ? endThreadContextDrag()
        : moveThreadContextDrag(point, { title, count: 1, threads: [thread] }),
    onPending: () => {},
    onAbort: () => {},
    onCancel: () => {},
    onEnd: () => {},
  });
}
