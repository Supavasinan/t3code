import { expect, it } from "vite-plus/test";

import { contextFill } from "./contextFill";

it("measures context to the model's limit and marks where it compacts", () => {
  const maxTokens = 1_000_000;
  expect(
    contextFill({ usedTokens: 361_000, maxTokens, autoCompactThreshold: 417_000 }),
  ).toStrictEqual({
    percent: 36,
    compactsAt: 417_000,
    linePercent: 42,
    left: 56_000,
    tone: null,
  });
  expect(
    contextFill({ usedTokens: 430_000, maxTokens, autoCompactThreshold: 417_000 }),
  ).toMatchObject({ percent: 43, left: 0, tone: "warning" });
  expect(contextFill({ usedTokens: 910_000, maxTokens, autoCompactThreshold: null })).toMatchObject(
    { percent: 91, linePercent: null, left: 90_000, tone: "error" },
  );
  expect(
    contextFill({ usedTokens: 5_000, maxTokens: null, autoCompactThreshold: null }),
  ).toBeNull();
});
