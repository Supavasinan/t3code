import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import {
  THREAD_CONTEXT_DROP_EVENT,
  threadContextDropTargetProps,
} from "../components/chat/threadContextDrag";
import { useSideThreadTrigger } from "./useSideThreadTrigger";

const agent = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("agent"),
  title: "Review the checkout",
};

function AgentRow({ open }: { readonly open: () => void }) {
  const trigger = useSideThreadTrigger();
  return (
    <button type="button" style={{ width: 200, height: 30 }} {...trigger(open, { thread: agent })}>
      {agent.title}
    </button>
  );
}

it("drags an agent to where a session opens, and still opens it on a click", async () => {
  const open = vi.fn();
  const dropped = vi.fn();
  await using screen = await render(
    <>
      <AgentRow open={open} />
      <div
        ref={(area) => {
          const drop = (event: Event) => dropped((event as CustomEvent).detail);
          area?.addEventListener(THREAD_CONTEXT_DROP_EVENT, drop);
          return () => area?.removeEventListener(THREAD_CONTEXT_DROP_EVENT, drop);
        }}
        data-testid="area"
        style={{ width: 200, height: 200 }}
        {...threadContextDropTargetProps("panel")}
      />
    </>,
  );
  const row = screen.getByRole("button", { name: agent.title });
  const area = screen.getByTestId("area");
  const press = (to: DOMRect, dx: number) => {
    const from = row.element().getBoundingClientRect();
    const fire = (type: string, x: number, y: number, buttons: number) =>
      row.element().dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          isPrimary: true,
          pointerId: 1,
          pointerType: "mouse",
          button: type === "pointermove" ? -1 : 0,
          buttons,
          clientX: x,
          clientY: y,
        }),
      );
    fire("pointerdown", from.left + 10, from.top + 10, 1);
    fire("pointermove", to.left + dx, to.top + 12, 1);
    fire("pointermove", to.left + dx + 1, to.top + 12, 1);
    fire("pointerup", to.left + dx + 1, to.top + 12, 0);
  };

  press(area.element().getBoundingClientRect(), 40);
  expect(dropped).toHaveBeenCalledExactlyOnceWith([agent]);

  // A pointer that slips during a click stays on the row.
  press(row.element().getBoundingClientRect(), 40);
  expect(dropped).toHaveBeenCalledOnce();

  await row.click();
  expect(open).toHaveBeenCalledOnce();
});
