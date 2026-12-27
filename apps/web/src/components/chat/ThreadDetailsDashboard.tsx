import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { useAtomValue } from "@effect/atom-react";
import {
  type HostStorageSummary,
  percentOf,
  summarizeHostStorage,
} from "@t3tools/client-runtime/host-storage";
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
import { T, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { useThreadStructureValue } from "../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { environmentThreadDetails } from "../../state/threads";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { AutoCompactField } from "./AutoCompactField";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { DiskTooltip, toneOf, useMachineLoad } from "./ThreadDetailsMachineLoad";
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
const RING_COLORS = ["text-primary", "text-update", "text-success", "text-primary"] as const;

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
  const ringLimits = limits.slice(0, fill === null ? 3 : 2);
  const limitKey = ({ window }: (typeof limits)[number]) => `${window.kind}:${window.id}`;
  const arcs: ReadonlyArray<Arc> = [
    ...(fill === null
      ? []
      : [{ percent: fill.percent, tone: fill.tone, linePercent: fill.linePercent }]),
    ...ringLimits.map((limit) => ({
      percent: limit.displayed,
      tone: limit.tone,
      linePercent: null,
    })),
  ].map((arc, index) => ({ ...arc, color: RING_COLORS[index + (fill === null ? 1 : 0)]! }));
  if (!context && !load && limits.length === 0 && notice === null) return null;

  return (
    <ThreadDetailsSection
      headingId="thread-details-dashboard-heading"
      title={gt`Dashboard`}
      showHeading={false}
    >
      <div className="flex flex-col gap-2.5 px-2.5 py-1 text-xs" data-thread-dashboard>
        {arcs.length > 0 ? (
          <div className="flex items-center gap-2.5">
            <Rings arcs={arcs} />
            <div className="-me-1 min-w-0 flex-1">
              {fill !== null && context ? (
                <Popover>
                  <PopoverTrigger
                    render={
                      <LegendRow
                        arc={arcs[0]!}
                        label={gt({ context: "context window row label" })`Context`}
                        value={
                          fill.compactsAt === null
                            ? tokens(fill.left)
                            : gt({
                                context: "tokens left before the context window is compacted",
                              })`${{ tokens: tokens(fill.left) }} left`
                        }
                        detail={
                          fill.compactsAt === null
                            ? gt`${{ percent: fill.percent }}% used`
                            : gt`${{ percent: fill.percent }}% used. Compacts in ${{ tokens: tokens(fill.left) }} tokens`
                        }
                      />
                    }
                  />
                  <PopoverPopup
                    side="left"
                    align="start"
                    sideOffset={16}
                    width="sm"
                    padding="compact"
                  >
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
                  </PopoverPopup>
                </Popover>
              ) : null}
              {ringLimits.map((limit, index) => (
                <Tooltip key={limitKey(limit)}>
                  <TooltipTrigger
                    render={
                      <LegendRow
                        render={<Link to="/usage" onClick={openUsageLimits} />}
                        arc={arcs[index + (fill === null ? 0 : 1)]!}
                        label={limitLabel(limit)}
                        value={resetIn(limit)}
                        detail={limitDetail(limit)}
                      />
                    }
                  />
                  <TooltipPopup side="left" sideOffset={16} describesTrigger={false}>
                    {limitDetail(limit)}
                  </TooltipPopup>
                </Tooltip>
              ))}
            </div>
          </div>
        ) : null}
        {load ? (
          <MachineMeters
            samples={recordSample(environmentId, load.snapshot)}
            storage={storage}
            pressure={load.pressure}
            separated={arcs.length > 0}
          />
        ) : null}
        <dl className="flex flex-col gap-1.5 empty:hidden">
          {notice === null ? null : (
            <Row label={gt({ context: "usage limits row label" })`Limits`} value={notice} />
          )}
          {limits
            .slice(ringLimits.length)
            // An untouched model limit says nothing; the Usage page lists them all.
            .filter((limit) => limit.left < 100)
            .map((limit) => (
              <Row
                key={limitKey(limit)}
                label={limitLabel(limit)}
                value={`${limit.displayed}%`}
                tone={limit.tone}
                detail={limitDetail(limit)}
              />
            ))}
          <ThreadCostRow threadRef={isServerThread ? threadRef : null} now={now} />
        </dl>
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

interface Arc {
  readonly percent: number;
  readonly tone: UsageTone;
  readonly color: string;
  /** Where to draw a line across the ring, clockwise from the top. */
  readonly linePercent: number | null;
}

/** Up to three rings inside each other. The list beside them names each one. */
function Rings({ arcs }: { readonly arcs: ReadonlyArray<Arc> }) {
  return (
    <svg viewBox="0 0 72 72" aria-hidden className="size-18 shrink-0 -rotate-90" data-rings>
      {arcs.map(({ percent, tone, color, linePercent }, index) => {
        const radius = 32 - index * 8;
        return (
          <g key={radius} className={toneStroke(tone, color)} stroke="currentColor" fill="none">
            <circle cx="36" cy="36" r={radius} strokeWidth="5" opacity="0.2" />
            {percent > 0 ? (
              <circle
                cx="36"
                cy="36"
                r={radius}
                strokeWidth="5"
                strokeLinecap="round"
                pathLength="100"
                strokeDasharray={`${Math.min(100, percent)} 100`}
              />
            ) : null}
            {linePercent === null ? null : (
              <line
                x1={36 + radius - 4}
                x2={36 + radius + 4}
                y1="36"
                y2="36"
                stroke="currentColor"
                strokeWidth="2"
                transform={`rotate(${linePercent * 3.6} 36 36)`}
                className="text-foreground"
                data-ring-line
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

function LegendRow({
  arc,
  label,
  value,
  detail,
  render,
  // A trigger passes its own empty children, which would replace the ones below.
  children: _,
  ...props
}: Omit<useRender.ComponentProps<"button">, "value"> & {
  readonly arc: Arc;
  readonly label: string;
  /** What is left, or the time until a reset. */
  readonly value: string | null;
  readonly detail: string;
}) {
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(
      {
        type: render ? undefined : "button",
        "aria-label": `${label}: ${detail}`,
        className:
          "flex h-6 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1 text-start outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-8",
        children: (
          <>
            <span
              className={cn(
                "size-2 shrink-0 rounded-full bg-current",
                toneStroke(arc.tone, arc.color),
              )}
            />
            <span className="min-w-0 truncate">{label}</span>
            <span className={cn("font-semibold tabular-nums", arc.tone && toneText(arc.tone))}>
              {arc.percent}%
            </span>
            {value === null ? null : (
              <span className="ms-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
                {value}
              </span>
            )}
          </>
        ),
      },
      props,
    ),
  });
}

function MachineMeters({
  samples,
  storage,
  pressure,
  separated,
}: {
  readonly samples: ReadonlyArray<HostResourcesSnapshot>;
  readonly storage: HostStorageSummary | null;
  readonly pressure: NonNullable<ReturnType<typeof useMachineLoad>>["pressure"];
  readonly separated: boolean;
}) {
  const gt = useGT();
  const memoryOf = ({ availableMemoryBytes, totalMemoryBytes }: HostResourcesSnapshot) =>
    totalMemoryBytes > 0 ? percentOf(1 - availableMemoryBytes / totalMemoryBytes) : null;
  const cpuOf = ({ cpuUtilization }: HostResourcesSnapshot) =>
    cpuUtilization === null ? null : percentOf(cpuUtilization);
  const latest = samples.at(-1);
  const disk = storage?.primary;
  return (
    <div
      className={cn(
        "grid grid-cols-[1fr_1.15fr_1fr] gap-3",
        separated && "-mx-4.5 border-t border-border/65 px-4.5 pt-2.5",
      )}
    >
      <Meter
        label={gt({ context: "machine load row label" })`CPU`}
        percent={latest ? cpuOf(latest) : null}
        tone={toneOf(pressure?.cpu)}
        detail={<History samples={samples} percentOfSample={cpuOf} color="text-update" />}
      />
      <Meter
        label={gt({ context: "machine load row label" })`Memory`}
        percent={latest ? memoryOf(latest) : null}
        tone={toneOf(pressure?.memory)}
        detail={<History samples={samples} percentOfSample={memoryOf} color="text-success" />}
      />
      <Meter
        label={gt({ context: "machine load row label" })`Disk`}
        percent={disk ? disk.usedPercent : null}
        // The server warns by free space, which a big disk still has when it is nearly full.
        tone={toneOf(pressure?.disk) ?? (disk && disk.usedPercent >= 90 ? "warning" : null)}
        detail={
          storage ? (
            <DiskTooltip
              storage={storage}
              diskPressure={pressure?.disk}
              pressureFreeBytes={pressure?.diskFreeBytes}
            />
          ) : null
        }
      />
    </div>
  );
}

function Meter({
  label,
  percent,
  tone,
  detail,
}: {
  readonly label: string;
  readonly percent: number | null;
  readonly tone: UsageTone;
  readonly detail: ReactNode;
}) {
  if (percent === null) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<div tabIndex={0} />}
        className="min-w-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex items-baseline justify-between gap-1">
          <span className="min-w-0 truncate text-2xs text-muted-foreground">{label}</span>
          <span className={cn("shrink-0 font-medium tabular-nums", toneText(tone))}>
            {percent}%
          </span>
        </span>
        <span
          className={cn(
            "mt-1.5 block h-1 overflow-hidden rounded-full bg-current/20",
            toneStroke(tone, "text-muted-foreground"),
          )}
        >
          <span
            className="block h-full rounded-full bg-current"
            style={{ width: `${Math.min(100, percent)}%` }}
          />
        </span>
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        {detail}
      </TooltipPopup>
    </Tooltip>
  );
}

/** The last ten minutes of one reading. The right edge is now. */
function History({
  samples,
  percentOfSample,
  color,
}: {
  readonly samples: ReadonlyArray<HostResourcesSnapshot>;
  readonly percentOfSample: (sample: HostResourcesSnapshot) => number | null;
  readonly color: string;
}) {
  const latest = samples.at(-1);
  if (!latest) return null;
  const points = samples.flatMap((sample) => {
    const percent = percentOfSample(sample);
    const x = 100 - ((latest.sampledAt - sample.sampledAt) / HISTORY_MS) * 100;
    return percent === null ? [] : [`${x.toFixed(1)},${(23 - percent * 0.22).toFixed(1)}`];
  });
  return (
    <span className="block">
      <T>Last 10 minutes</T>
      <svg
        viewBox="0 0 100 24"
        preserveAspectRatio="none"
        aria-hidden
        className={cn("mt-1 h-10 w-40 border-b border-border", color)}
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
    </span>
  );
}
