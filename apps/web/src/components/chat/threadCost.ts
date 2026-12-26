import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import type { UsageBucket } from "@t3tools/contracts/usage";

export interface ModelTokens {
  readonly model: string;
  readonly input: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly output: number;
}

/** Main-agent tokens of the loaded turns by model. Rewound turns count, since they were billed too. */
export function selectThreadTokens(structure: ThreadStructure | null): ReadonlyArray<ModelTokens> {
  const byModel = new Map<string, ModelTokens>();
  for (const { turnTokenUsage: usage, model: reported } of structure?.providerTurns ?? []) {
    if (!usage || usage.localCommand) continue;
    const model = reported ?? usage.models?.[0] ?? "";
    const cacheRead = usage.cachedInputTokens ?? 0;
    const cacheWrite = usage.cacheCreationTokens ?? 0;
    const sum = byModel.get(model);
    byModel.set(model, {
      model,
      // `inputTokens` includes cache reads and writes.
      input: (sum?.input ?? 0) + Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite),
      cacheRead: (sum?.cacheRead ?? 0) + cacheRead,
      cacheWrite: (sum?.cacheWrite ?? 0) + cacheWrite,
      output: (sum?.output ?? 0) + (usage.outputTokens ?? 0),
    });
  }
  return [...byModel.values()];
}

const CATEGORIES = [
  ["input", "uncachedInputTokens"],
  ["cacheRead", "cachedInputTokens"],
  ["cacheWrite", "cacheCreationTokens"],
  ["output", "outputTokens"],
] as const;

/**
 * Prices the thread at the average rate the Usage page charged for the same model and token kind,
 * which follows T3 Code's price table and custom prices. Null when a rate is unknown.
 */
export function estimateThreadCost(
  tokens: ReadonlyArray<ModelTokens>,
  buckets: ReadonlyArray<UsageBucket>,
): number | null {
  if (tokens.length === 0) return null;
  let cost = 0;
  for (const used of tokens) {
    const priced = buckets.filter(
      (bucket) => bucket.model === used.model && bucket.unpricedRecords === 0,
    );
    for (const [category, counted] of CATEGORIES) {
      if (used[category] === 0) continue;
      let usd = 0;
      let count = 0;
      for (const { categoryCostUsd, totals } of priced) {
        if (!categoryCostUsd) continue;
        usd += categoryCostUsd[category];
        count += totals[counted];
      }
      if (count === 0) return null;
      cost += (used[category] * usd) / count;
    }
  }
  return cost;
}
