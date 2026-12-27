import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { render } from "../../../test/render";
import { ThreadDetailsDashboard } from "./ThreadDetailsDashboard";

const NOW = "2026-01-01T12:00:00.000Z";
const instanceId = ProviderInstanceId.make("claudeAgent");
const limit = (id: string, usedPercent: number, hours: number) => ({
  id,
  kind: id === "Session" ? ("session" as const) : ("weekly" as const),
  label: id,
  usedPercent,
  resetsAt: new Date(Date.parse(NOW) + hours * 3_600_000).toISOString(),
});
const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: NOW,
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt: NOW,
    windows: [limit("Session", 41, 2), limit("Weekly", 12, 60), limit("Opus", 0, 60)],
  },
};

const environmentId = EnvironmentId.make("environment");
const host: HostResourcesSnapshot = {
  sampledAt: Date.parse(NOW),
  cpuUtilization: 0.46,
  cpuCount: 8,
  availableMemoryBytes: 1e9,
  totalMemoryBytes: 8e9,
  diskFreeBytes: 35e9,
  diskTotalBytes: 500e9,
};

it("puts the context and the limits on one ring, and names each beside it", async () => {
  using stack = new DisposableStack();
  const settings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(settings));
  __setClientSettingsForTests({ ...settings, usageLimitsShowUsed: true });
  vi.setSystemTime(NOW);
  stack.defer(() => vi.useRealTimers());
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(serverEnvironment.providersValueAtom(environmentId), [provider]),
      Atom.initialValue(
        serverEnvironment.liveHostResources({ environmentId, input: {} }),
        AsyncResult.success(host),
      ),
      Atom.initialValue(
        environmentPresentations.presentationsAtom,
        new Map([[environmentId, { connection: { phase: "connected" } }]]) as never,
      ),
    ],
  });
  stack.defer(() => registry.dispose());
  await using screen = await render(
    <RegistryContext value={registry}>
      <div className="w-70 bg-popover px-2">
        <ThreadDetailsDashboard
          threadRef={{ environmentId, threadId: ThreadId.make("thread") }}
          isServerThread={false}
          cwd={null}
          usage={{
            providerInstanceId: instanceId,
            model: null,
            sources: [],
            contextWindow: {
              usedTokens: 76_000,
              maxTokens: 200_000,
              autoCompactThreshold: 160_000,
            } as never,
          }}
        />
      </div>
    </RegistryContext>,
  );

  const context = screen.getByRole("button", { name: /^Context: 38% used\. Compacts in 84k/ });
  await expect.element(context).toHaveTextContent("Context38%84k left");
  await expect
    .element(screen.getByRole("link", { name: "Session: 41% used. Resets in 2h 0m" }))
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: /^Weekly: 12% used/ })).toBeVisible();
  // An untouched limit has nothing to say.
  expect(screen.container.textContent).not.toContain("Opus");

  const rings = screen.container.querySelector("[data-rings]")!;
  expect(
    [...rings.querySelectorAll("[stroke-dasharray]")].map((arc) =>
      arc.getAttribute("stroke-dasharray"),
    ),
  ).toEqual(["38 100", "41 100", "12 100"]);
  // The line stands where the context is compacted: at 80%.
  expect(rings.querySelector("[data-ring-line]")!.getAttribute("transform")).toBe(
    "rotate(288 36 36)",
  );

  // Plenty of space is free, but the disk is nearly full.
  expect(getComputedStyle(screen.getByText("93%").element()).color).not.toBe(
    getComputedStyle(screen.getByText("46%").element()).color,
  );

  await userEvent.click(context);
  await expect.element(page.getByText("Compacts at")).toBeVisible();
});
