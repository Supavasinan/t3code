import { useAtomValue } from "@effect/atom-react";
import { percentOf, summarizeHostStorage } from "@t3tools/client-runtime/host-storage";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { usageSummaryInput } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import type { UsageSummary } from "@t3tools/contracts/usage";
import { formatTokens, formatUsd, makeWindow } from "@t3tools/shared/usageFormat";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { formatBytes } from "../../lib/formatBytes";
import { cn } from "../../lib/utils";
import { useThreadStructureValue } from "../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { environmentThreadDetails } from "../../state/threads";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { AutoCompactField } from "./AutoCompactField";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { toneOf, useMachineLoad } from "./ThreadDetailsMachineLoad";
import {
  limitReading,
  openUsageLimits,
  type ThreadDetailsUsageInput,
  type UsageTone,
} from "./ThreadDetailsUsage";
import { resolveThreadDetailsLimits, resolveThreadHttpQuotas } from "./ThreadDetailsUsage.logic";
import { contextFill } from "./contextFill";
import { estimateThreadCost, selectThreadTokens } from "./threadCost";

const NO_SUMMARY_ATOM = Atom.make(AsyncResult.initial<UsageSummary, never>());
const NO_HISTORY_ATOM = Atom.make(null);
const HISTORY_MS = 10 * 60_000;
const RING_COLORS = ["text-primary", "text-update", "text-success"] as const;

const toneText = (tone: UsageTone) =>
  tone === "error"
    ? "text-error-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : "text-foreground/80";
const toneStroke = (tone: UsageTone, color: string) =>
  tone === "error" ? "text-error" : tone === "warning" ? "text-warning" : color;

// Outside React, so a thread switch or a closed card keeps the graph.
const samplesByEnvironment = new Map<EnvironmentId, ReadonlyArray<HostResourcesSnapshot>>();

function recordSample(environmentId: EnvironmentId, sample: HostResourcesSnapshot) {
  const samples = samplesByEnvironment.get(environmentId) ?? [];
  if (samples.at(-1)?.sampledAt === sample.sampledAt) return samples;
  const next = [
    ...samples.filter((earlier) => earlier.sampledAt > sample.sampledAt - HISTORY_MS),
    sample,
  ];
  samplesByEnvironment.set(environmentId, next);
  return next;
}

/** Context, plan limits, cost and machine load of one thread at a glance. */
export function ThreadDetailsDashboard({
  threadRef,
  isServerThread,
  cwd,
  usage,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly isServerThread: boolean;
  readonly cwd: string | null;
  readonly usage: ThreadDetailsUsageInput;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { environmentId } = threadRef;
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const { providerInstanceId, model, sources, contextWindow: context } = usage;
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const notice = resolved?.kind === "instance" ? limitsNotice(resolved.limits, m) : null;
  const limits = [
    ...(resolved?.kind === "pool"
      ? resolved.windows
      : notice === null
        ? (resolved?.limits.windows ?? [])
        : []),
    ...resolveThreadHttpQuotas(providerInstanceId, sources).map((quota) => quota.window),
  ].map((window) => limitReading(window, now, showUsed));
  const resetIn = ({ window, next }: (typeof limits)[number]) => {
    const at = Date.parse(
      ("members" in window ? next?.member.window.resetsAt : window.resetsAt) ?? "",
    );
    return at > now ? formatDuration(at - now, m) : null;
  };
  const limitDetail = (limit: (typeof limits)[number]) => {
    const reset = resetIn(limit);
    const percent = showUsed
      ? gt`${{ used: limit.displayed }}% used`
      : gt`${{ left: limit.left }}% left`;
    return reset === null ? percent : gt`${{ percent }}. Resets in ${{ duration: reset }}`;
  };
  // Context counts up, so a limit shown as what is left has to say so.
  const limitLabel = ({ window }: (typeof limits)[number]) =>
    showUsed ? window.label : gt`${{ label: window.label }} left`;

  const fill = context ? contextFill(context) : null;
  const tokens = (value: number) => formatContextWindowTokens(value, locale);
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  const load = useMachineLoad(environmentId);
  const storage = load && summarizeHostStorage(load.snapshot);
  const rings = limits.slice(0, fill === null ? 3 : 2);
  if (!context && !load && limits.length === 0 && notice === null) return null;

  return (
    <ThreadDetailsSection
      headingId="thread-details-dashboard-heading"
      title={gt`Dashboard`}
      showHeading={false}
    >
      <div className="flex flex-col gap-2.5 px-2.5 py-1 text-xs" data-thread-dashboard>
        {fill !== null || rings.length > 0 ? (
          <div className="flex justify-around">
            {fill !== null && context ? (
              <Ring
                label={gt({ context: "context window row label" })`Context`}
                percent={fill.percent}
                tone={fill.tone}
                color={RING_COLORS[0]}
                linePercent={fill.linePercent}
                caption={fill.compactsAt === null ? gt`left` : gt`compacts in`}
                captionValue={tokens(fill.left)}
                detail={
                  fill.compactsAt === null
                    ? gt`${{ percent: fill.percent }}% used`
                    : gt`${{ percent: fill.percent }}% used. Compacts in ${{ tokens: tokens(fill.left) }} tokens`
                }
                popover={
                  <div className="flex flex-col gap-2.5 text-xs">
                    <dl className="flex flex-col gap-1.5">
                      <Row label={gt`Used`} value={tokens(context.usedTokens)} />
                      {fill.compactsAt === null ? null : (
                        <Row label={gt`Compacts at`} value={tokens(fill.compactsAt)} />
                      )}
                      {context.maxTokens ? (
                        <Row label={gt`Model limit`} value={tokens(context.maxTokens)} />
                      ) : null}
                    </dl>
                    {provider ? (
                      <AutoCompactField
                        environmentId={environmentId}
                        provider={provider}
                        providers={providers}
                      />
                    ) : null}
                  </div>
                }
              />
            ) : null}
            {rings.map((limit, index) => {
              const reset = resetIn(limit);
              return (
                <Ring
                  key={`${limit.window.kind}:${limit.window.id}`}
                  label={limitLabel(limit)}
                  percent={limit.displayed}
                  tone={limit.tone}
                  color={RING_COLORS[index + (fill === null ? 0 : 1)]!}
                  caption={gt`resets in`}
                  captionValue={reset}
                  detail={limitDetail(limit)}
                  opensUsage
                />
              );
            })}
          </div>
        ) : null}
        <dl className="flex flex-col gap-1.5">
          {notice === null ? null : (
            <Row label={gt({ context: "usage limits row label" })`Limits`} value={notice} />
          )}
          {limits.slice(rings.length).map((limit) => (
            <Row
              key={`${limit.window.kind}:${limit.window.id}`}
              label={limitLabel(limit)}
              value={`${limit.displayed}%`}
              tone={limit.tone}
              detail={limitDetail(limit)}
            />
          ))}
          <ThreadCostRow threadRef={isServerThread ? threadRef : null} now={now} />
        </dl>
        {load ? (
          <MachineGraphs
            samples={recordSample(environmentId, load.snapshot)}
            cpuTone={toneOf(load.pressure?.cpu)}
            memoryTone={toneOf(load.pressure?.memory)}
          />
        ) : null}
        {storage ? (
          <dl>
            <Row
              label={gt({ context: "machine load row label" })`Disk`}
              value={`${formatBytes(storage.primary.usedBytes)} / ${formatBytes(storage.primary.totalBytes)}`}
              tone={toneOf(load?.pressure?.disk)}
            />
          </dl>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

function ThreadCostRow({
  threadRef,
  now,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly now: number;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const tokens = useThreadStructureValue(threadRef, selectThreadTokens);
  const history = useAtomValue(
    threadRef === null ? NO_HISTORY_ATOM : environmentThreadDetails.historyAtom(threadRef),
  );
  const summary = useAtomValue(
    threadRef === null || tokens.length === 0 ? NO_SUMMARY_ATOM : ratesAtom(threadRef, now),
  );
  if (tokens.length === 0) return null;
  const buckets = AsyncResult.getOrElse(summary, () => null)?.buckets ?? [];
  const cost = estimateThreadCost(tokens, buckets);
  const total = tokens.reduce(
    (sum, used) => sum + used.input + used.cacheRead + used.cacheWrite + used.output,
    0,
  );
  const partial = history?.hasMoreHistory === true || (history?.gaps?.length ?? 0) > 0;
  const amount = cost === null ? formatTokens(total, locale) : formatUsd(cost, locale);
  return (
    <Row
      label={gt`This thread`}
      value={
        cost === null
          ? gt`${{ tokens: amount }}${{ more: partial ? "+" : "" }} tokens`
          : gt`${{ cost: amount }}${{ more: partial ? "+" : "" }} est.`
      }
      detail={
        partial
          ? gt`Finished turns at API prices, without subagents. Scroll up to load older turns.`
          : gt`Finished turns at API prices, without subagents. Not your subscription bill.`
      }
    />
  );
}

function ratesAtom({ environmentId }: ScopedThreadRef, now: number) {
  return ratesAtomFamily(JSON.stringify([environmentId, makeWindow(30, new Date(now))]));
}

// The Usage page's 30-day window, so both share one cached scan.
const ratesAtomFamily = Atom.family((key: string) => {
  const [environmentId, window] = JSON.parse(key) as [EnvironmentId, ReturnType<typeof makeWindow>];
  return Atom.make((get) =>
    get(
      serverEnvironment.usageSummary({
        environmentId,
        input: usageSummaryInput(
          window,
          get(serverEnvironment.usageModelFilterAtom(environmentId)),
        ),
      }),
    ),
  ).pipe(Atom.withLabel("thread-details:dashboard:rates"));
});

function Row({
  label,
  value,
  tone = null,
  detail,
}: {
  readonly label: string;
  readonly value: string;
  readonly tone?: UsageTone;
  readonly detail?: string;
}) {
  const cells = (
    <>
      <dt className="truncate text-muted-foreground">{label}</dt>
      <dd className={cn("shrink-0 font-medium tabular-nums", toneText(tone))}>{value}</dd>
    </>
  );
  const className = "flex items-baseline justify-between gap-3";
  if (detail === undefined) return <div className={className}>{cells}</div>;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<div tabIndex={0} />}
        className={cn(
          className,
          "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        )}
      >
        {cells}
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        {detail}
      </TooltipPopup>
    </Tooltip>
  );
}

function Ring({
  label,
  percent,
  tone,
  color,
  detail,
  linePercent = null,
  caption,
  captionValue,
  opensUsage = false,
  popover,
}: {
  readonly label: string;
  readonly percent: number;
  readonly tone: UsageTone;
  readonly color: string;
  readonly detail: string;
  /** Where to draw a line across the ring, clockwise from the top. */
  readonly linePercent?: number | null;
  readonly caption: string;
  /** Null hides the caption with it. */
  readonly captionValue: string | null;
  readonly opensUsage?: boolean;
  readonly popover?: ReactNode;
}) {
  const ring = (
    <>
      <span className="relative grid size-16 place-items-center">
        <svg viewBox="0 0 64 64" aria-hidden className="absolute inset-0 -rotate-90">
          <circle
            cx="32"
            cy="32"
            r="28"
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            className="text-muted-foreground/20"
          />
          {percent > 0 ? (
            <circle
              cx="32"
              cy="32"
              r="28"
              fill="none"
              stroke="currentColor"
              strokeWidth="5"
              strokeLinecap="round"
              pathLength="100"
              strokeDasharray={`${Math.min(100, percent)} 100`}
              className={toneStroke(tone, color)}
            />
          ) : null}
          {linePercent === null ? null : (
            <line
              x1="55"
              x2="64"
              y1="32"
              y2="32"
              stroke="currentColor"
              strokeWidth="2.5"
              transform={`rotate(${linePercent * 3.6} 32 32)`}
              className="text-foreground"
              data-ring-line
            />
          )}
        </svg>
        <span className={cn("text-sm font-semibold tabular-nums", tone && toneText(tone))}>
          {percent}%
        </span>
      </span>
      <span className="max-w-full truncate text-2xs font-medium">{label}</span>
      {captionValue === null ? null : (
        <span className="flex max-w-full flex-col items-center text-2xs">
          <span className="max-w-full truncate text-muted-foreground">{caption}</span>
          <span className="max-w-full truncate font-medium tabular-nums">{captionValue}</span>
        </span>
      )}
    </>
  );
  const shared = {
    "aria-label": `${label}: ${detail}`,
    className:
      "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-lg px-0.5 py-1 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
  };
  if (popover) {
    return (
      <Popover>
        <PopoverTrigger render={<button type="button" {...shared} />}>{ring}</PopoverTrigger>
        <PopoverPopup side="left" align="start" sideOffset={16} width="sm" padding="compact">
          {popover}
        </PopoverPopup>
      </Popover>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          opensUsage ? (
            <Link to="/usage" onClick={openUsageLimits} {...shared} />
          ) : (
            <div role="img" tabIndex={0} {...shared} />
          )
        }
      >
        {ring}
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16} describesTrigger={false}>
        {detail}
      </TooltipPopup>
    </Tooltip>
  );
}

function MachineGraphs({
  samples,
  cpuTone,
  memoryTone,
}: {
  readonly samples: ReadonlyArray<HostResourcesSnapshot>;
  readonly cpuTone: UsageTone;
  readonly memoryTone: UsageTone;
}) {
  const gt = useGT();
  const memoryOf = ({ availableMemoryBytes, totalMemoryBytes }: HostResourcesSnapshot) =>
    totalMemoryBytes > 0 ? percentOf(1 - availableMemoryBytes / totalMemoryBytes) : null;
  const cpuOf = ({ cpuUtilization }: HostResourcesSnapshot) =>
    cpuUtilization === null ? null : percentOf(cpuUtilization);
  return (
    <div className="grid grid-cols-2 gap-3">
      <Graph
        label={gt({ context: "machine load row label" })`CPU`}
        samples={samples}
        percentOfSample={cpuOf}
        tone={cpuTone}
        color="text-update"
      />
      <Graph
        label={gt({ context: "machine load row label" })`Memory`}
        samples={samples}
        percentOfSample={memoryOf}
        tone={memoryTone}
        color="text-success"
      />
    </div>
  );
}

function Graph({
  label,
  samples,
  percentOfSample,
  tone,
  color,
}: {
  readonly label: string;
  readonly samples: ReadonlyArray<HostResourcesSnapshot>;
  readonly percentOfSample: (sample: HostResourcesSnapshot) => number | null;
  readonly tone: UsageTone;
  readonly color: string;
}) {
  const latest = samples.at(-1);
  const current = latest ? percentOfSample(latest) : null;
  if (!latest || current === null) return null;
  const points = samples.flatMap((sample) => {
    const percent = percentOfSample(sample);
    // The right edge is now and the left edge ten minutes ago.
    const x = 100 - ((latest.sampledAt - sample.sampledAt) / HISTORY_MS) * 100;
    return percent === null ? [] : [`${x.toFixed(1)},${(23 - percent * 0.22).toFixed(1)}`];
  });
  return (
    <div className="min-w-0">
      <dl>
        <Row label={label} value={`${current}%`} tone={tone} />
      </dl>
      <svg
        viewBox="0 0 100 24"
        preserveAspectRatio="none"
        aria-hidden
        className={cn("mt-1 h-7 w-full border-b border-border/65", toneStroke(tone, color))}
      >
        <polyline
          points={points.join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}
