import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect } from "react";

import {
  canOpenLinksInApp,
  claudeArtifactId,
  findClaudeArtifactUrl,
} from "../browser/browserLinkTarget";
import { openUrlInPreview } from "../browser/openFileInPreview";
import { previewEnvironment } from "../state/preview";
import { useAtomCommand } from "../state/use-atom-command";
import type { ChatMessage } from "../types";

// The run each thread was last seen working on, with the artifacts already opened for it. Kept
// outside React so a run that ends while another thread is on screen still shows its artifact.
const watchedRuns = new Map<string, { runId: RunId; opened: Set<string> }>();

/**
 * What may open without a click. A reply can repeat text the agent was tricked with, so this leaves
 * out public artifacts, which anyone can publish, and a query or hash, which could carry data out.
 */
function withoutClick(url: string): string | null {
  const { origin, pathname } = new URL(url);
  return /^\/(?:code\/)?artifact\/[\w-]+$/.test(pathname) ? origin + pathname : null;
}

/**
 * The artifact to open now: the newest one a finished reply of the watched run links. Older runs
 * never open anything, so visiting a thread does not bring back artifacts from days ago.
 */
export function takeNewArtifactUrl(
  threadKey: string,
  runningRunId: RunId | null,
  messages: ReadonlyArray<Pick<ChatMessage, "role" | "runId" | "streaming" | "text">>,
): string | null {
  let watched = watchedRuns.get(threadKey);
  if (runningRunId !== null && watched?.runId !== runningRunId) {
    watched = { runId: runningRunId, opened: new Set() };
    watchedRuns.set(threadKey, watched);
  }
  if (!watched) return null;
  const { runId, opened } = watched;
  // A reply still streaming can end in half a link.
  const url = messages
    .filter((message) => message.role === "assistant" && message.runId === runId)
    .filter((message) => !message.streaming)
    .map((message) => findClaudeArtifactUrl(message.text))
    .map((found) => found && withoutClick(found))
    .findLast((found) => found !== null);
  const id = url ? claudeArtifactId(url) : null;
  if (!url || id === null || opened.has(id)) return null;
  opened.add(id);
  return url;
}

/** Shows an artifact in the right panel when the agent links it, as Claude's desktop app does. */
export function useOpenNewArtifacts(input: {
  /** Null where the panel would cover the chat or does not exist. */
  readonly threadRef: ScopedThreadRef | null;
  readonly runningRunId: RunId | null;
  readonly messages: ReadonlyArray<ChatMessage>;
}) {
  const { threadRef, runningRunId, messages } = input;
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens a browser tab when the agent's reply arrives, which no user event marks
  useEffect(() => {
    if (threadRef === null || !canOpenLinksInApp(threadRef)) return;
    const url = takeNewArtifactUrl(scopedThreadKey(threadRef), runningRunId, messages);
    // On failure the link in the reply still works.
    if (url !== null) void openUrlInPreview({ threadRef, url, openPreview, automatic: true });
  }, [threadRef, runningRunId, messages, openPreview]);
}
