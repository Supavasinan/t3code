import {
  type SideThreadOpenIntent,
  sideThreadOpenIntentOf,
} from "@t3tools/client-runtime/side-thread";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  createContext,
  use,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { canOpenSessionBeside, openSessionBeside } from "../components/chat/SessionPane";
import { startThreadDrag } from "../components/chat/startThreadDrag";
import type { ThreadContextDropRef } from "../components/chat/threadContextDrop.logic";
import { contextMenuSourceOf } from "../contextMenuSource";
import { useOwnerWindow } from "../lib/ownerWindow";
import { isMacPlatform } from "../lib/utils";
import { readLocalApi } from "../localApi";

/**
 * False where the threads a view names cannot be opened from it, such as a read-only timeline
 * with no environment behind it. Nothing that would open one is offered there.
 */
export const SideThreadsOpenContext = createContext(true);

/**
 * The handlers everything that opens a subagent, a side chat or a linked thread shares. `panel:
 * false` hides the panel action, and `thread` lets it be dragged into the split view. Where threads
 * cannot be opened (`SideThreadsOpenContext`) it gives no handlers at all.
 */
export function useSideThreadTrigger() {
  const gt = useGT();
  const canOpen = use(SideThreadsOpenContext);
  const view = useOwnerWindow();
  const router = useRouter({ warn: false });
  return (
    open: (intent: SideThreadOpenIntent) => void,
    options?: {
      readonly panel?: boolean;
      readonly thread?: (ThreadContextDropRef & { readonly title: string }) | undefined;
    },
  ) => {
    if (!canOpen) return {};
    // The split view is in the main window.
    const thread = view === window ? options?.thread : undefined;
    const mac = isMacPlatform(navigator.platform);
    return {
      ...(thread
        ? {
            onPointerDown: (event: ReactPointerEvent) =>
              void startThreadDrag(event.nativeEvent, thread, { from: event.currentTarget }),
          }
        : {}),
      onClick: (event: MouseEvent) => open(sideThreadOpenIntentOf(event, mac)),
      // Middle button: keeps the browser's autoscroll from starting under the click.
      onMouseDown: (event: MouseEvent) => {
        if (event.button === 1) event.preventDefault();
      },
      onAuxClick: (event: MouseEvent) => {
        if (event.button !== 1) return;
        event.preventDefault();
        open("alternate");
      },
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key !== "Enter" || sideThreadOpenIntentOf(event, mac) !== "alternate") return;
        event.preventDefault();
        open("alternate");
      },
      onContextMenu: (event: MouseEvent) => {
        const api = readLocalApi();
        if (!api) return;
        event.preventDefault();
        event.stopPropagation();
        const items = [
          ...(view !== window || options?.panel === false
            ? []
            : ([{ id: "panel", label: gt`Open in side panel` }] as const)),
          { id: "main", label: gt`Open in main view` },
          ...(thread && canOpenSessionBeside(thread)
            ? ([{ id: "beside", label: gt`Open in split view` }] as const)
            : []),
        ] as const;
        void api.contextMenu
          .show(items, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event))
          .then(
            (clicked) => {
              if (clicked === "panel" || clicked === "main") open(clicked);
              else if (clicked === "beside" && thread) openSessionBeside(router, thread);
            },
            () => undefined,
          );
      },
    };
  };
}
