import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { flushSync } from "react-dom";
import { dispatchCommandPalette } from "../commandPaletteStore";
import { startThreadDrag } from "./chat/startThreadDrag";

export const startPaletteThreadDrag = (
  event: PointerEvent,
  thread: ScopedThreadRef,
  title: string,
) =>
  startThreadDrag(
    event,
    { ...thread, title },
    { onStart: () => flushSync(() => dispatchCommandPalette({ _tag: "SetOpen", open: false })) },
  );
