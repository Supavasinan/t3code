import type { ThreadDetailsUsageInput, UsageTone } from "./ThreadDetailsUsage";

/** How full the model's context is, and where on that scale it compacts. */
export function contextFill({
  usedTokens,
  maxTokens,
  autoCompactThreshold,
}: Pick<
  NonNullable<ThreadDetailsUsageInput["contextWindow"]>,
  "usedTokens" | "maxTokens" | "autoCompactThreshold"
>) {
  const compactsAt = (autoCompactThreshold ?? 0) > 0 ? autoCompactThreshold! : null;
  const max = maxTokens ?? compactsAt ?? 0;
  if (max <= 0) return null;
  const percentOfMax = (value: number) => Math.min(100, Math.round((value / max) * 100));
  const percent = percentOfMax(usedTokens);
  const limit = compactsAt ?? max;
  // Compacting is routine, so nearing it only warns; running out of the model's context is an error.
  const tone: UsageTone =
    compactsAt !== null
      ? usedTokens >= compactsAt * 0.9
        ? "warning"
        : null
      : percent >= 90
        ? "error"
        : percent >= 80
          ? "warning"
          : null;
  return {
    percent,
    compactsAt,
    /** Where the line goes, unless it would sit at the end of the ring. */
    linePercent: compactsAt !== null && compactsAt < max ? percentOfMax(compactsAt) : null,
    left: Math.max(0, limit - usedTokens),
    tone,
  };
}
