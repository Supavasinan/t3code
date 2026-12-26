import { AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { BrowserLinkTarget } from "@t3tools/contracts/settings";

import { ensureClientSettingsHydrated, getClientSettings } from "~/hooks/useSettings";
import { readEnvironmentScope } from "~/state/session";
import { isPreviewAvailableFor } from "./previewRuntime";
import { isWebUrl } from "@t3tools/shared/url";

export { isWebUrl };

export interface ResolveLinkTargetInput {
  readonly url: string;
  readonly event: {
    readonly metaKey: boolean;
    readonly ctrlKey: boolean;
    readonly shiftKey?: boolean | undefined;
    readonly altKey?: boolean | undefined;
    readonly button?: number | undefined;
  };
  readonly preference: BrowserLinkTarget;
  readonly canOpenInApp: boolean;
}

/**
 * The artifact a claude.ai link opens: a page, canvas or doc. Claude's desktop app shows it in a
 * panel, so these links open here whatever the setting; a modifier key still opens the browser.
 */
export function claudeArtifactId(url: string): string | null {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "https:" || parsed.hostname !== "claude.ai") return null;
  return /\/artifacts?\/([\w-]+)/.exec(parsed.pathname)?.[1] ?? null;
}

/** The last artifact link in a reply, bare or Markdown, leaving out links quoted as code. */
export function findClaudeArtifactUrl(markdown: string): string | null {
  if (!markdown.includes("claude.ai/")) return null;
  const prose = markdown.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, " ");
  return (
    Array.from(prose.matchAll(/https:\/\/claude\.ai\/[^\s<>()[\]"'*|]+/g), ([url]) =>
      url.replace(/[.,;:!?]+$/, ""),
    ).findLast((url) => claudeArtifactId(url) !== null) ?? null
  );
}

export function resolveLinkTarget(input: ResolveLinkTargetInput): BrowserLinkTarget {
  if (
    input.event.metaKey ||
    input.event.ctrlKey ||
    input.event.shiftKey ||
    input.event.altKey ||
    input.event.button === 1
  )
    return "system";
  if (input.preference !== "app" && claudeArtifactId(input.url) === null) return "system";
  if (!input.canOpenInApp) return "system";
  if (!isWebUrl(input.url)) return "system";
  return "app";
}

/** Before hydration, the default "system" would ignore a saved "app" link target. */
export async function resolveBrowserLinkTargetPreference(): Promise<BrowserLinkTarget> {
  await ensureClientSettingsHydrated();
  return getClientSettings().browserLinkTarget;
}

export function canOpenLinksInApp(threadRef: ScopedThreadRef | null | undefined): boolean {
  return (
    threadRef != null &&
    readEnvironmentScope(threadRef.environmentId, AuthPreviewOperateScope) &&
    isPreviewAvailableFor(threadRef.environmentId)
  );
}
