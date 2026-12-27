import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import type { UsageBucket } from "@t3tools/contracts/usage";
import { describe, expect, it } from "vite-plus/test";

import { estimateThreadCost, selectThreadTokens } from "./threadCost";

const structure = (turns: ReadonlyArray<object>) =>
  ({ providerTurns: turns }) as unknown as ThreadStructure;
const bucket = (model: string, unpricedRecords = 0) =>
  ({
    model,
    unpricedRecords,
    totals: {
      uncachedInputTokens: 1_000,
      cachedInputTokens: 10_000,
      cacheCreationTokens: 1_000,
      outputTokens: 1_000,
      reasoningTokens: 0,
    },
    // $5 in, $0.50 cache read, $6.25 cache write and $25 out per million.
    categoryCostUsd: { input: 0.005, cacheRead: 0.005, cacheWrite: 0.00625, output: 0.025 },
  }) as unknown as UsageBucket;
const turn = (model: string) => ({
  model,
  turnTokenUsage: {
    inputTokens: 1_110_000,
    cachedInputTokens: 1_000_000,
    cacheCreationTokens: 100_000,
    outputTokens: 20_000,
  },
});

describe("thread cost", () => {
  it("adds turns by model and splits cached input out of the input total", () => {
    expect(
      selectThreadTokens(
        structure([
          turn("opus"),
          turn("opus"),
          { model: "opus" },
          { model: "opus", turnTokenUsage: { localCommand: true, inputTokens: 9 } },
        ]),
      ),
    ).toEqual([
      { model: "opus", input: 20_000, cacheRead: 2_000_000, cacheWrite: 200_000, output: 40_000 },
    ]);
    expect(selectThreadTokens(null)).toEqual([]);
  });

  it("prices each token kind at its own rate", () => {
    const tokens = selectThreadTokens(structure([turn("opus")]));
    // 10k × $5 + 1M × $0.50 + 100k × $6.25 + 20k × $25, per million.
    expect(estimateThreadCost(tokens, [bucket("opus"), bucket("other")])).toBeCloseTo(1.675, 6);
  });

  it("gives no estimate when any model has no known rate", () => {
    const tokens = selectThreadTokens(structure([turn("opus"), turn("new-model")]));
    expect(estimateThreadCost(tokens, [bucket("opus")])).toBeNull();
    expect(estimateThreadCost(tokens, [bucket("opus"), bucket("new-model", 1)])).toBeNull();
    expect(estimateThreadCost([], [bucket("opus")])).toBeNull();
  });
});
