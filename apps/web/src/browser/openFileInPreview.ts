import type { AssetCreateUrlResult, AssetResource } from "@t3tools/contracts/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PreviewOpenInput, PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import { mediaFileReference } from "@t3tools/client-runtime/media-reference";
import {
  type AtomCommandResult,
  mapAtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { resolveAssetUrl } from "~/assets/assetUrls";
import {
  isPreviewAvailableFor,
  previewRuntimeFor,
  rendersServerTabNatively,
} from "~/browser/previewRuntime";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { previewBridge } from "~/components/preview/previewBridge";
import {
  applyPreviewServerSnapshot,
  readThreadPreviewState,
  rememberPreviewUrl,
  setActivePreviewTab,
  updatePreviewServerSnapshot,
} from "~/previewStateStore";
import {
  openPanelInPlace,
  rightPanelHostRef,
  selectSelectedRightPanelSurface,
  startPanelOpen,
  useRightPanelStore,
} from "~/rightPanelStore";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { resolveBrowserDefaults } from "./browserDefaults";
import { claudeArtifactId } from "./browserLinkTarget";
import { getMessages, msg } from "gt-react";
import { markedTextEnglish, type MarkedText } from "@t3tools/client-runtime/errors";

export const isBrowserPreviewFile = (path: string): boolean => /\.(?:html?|pdf)$/i.test(path);

export class BrowserPreviewUnavailableError extends Schema.TaggedError<BrowserPreviewUnavailableError>()(
  "BrowserPreviewUnavailableError",
  { message: Schema.String },
) {}

export class BrowserSettingsReadError extends Schema.TaggedError<BrowserSettingsReadError>()(
  "BrowserSettingsReadError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Saved browser settings could not be loaded.")];
  }
}

export const isBrowserSettingsReadError = Schema.is(BrowserSettingsReadError);

export type OpenPreviewMutation<E = unknown> = (input: {
  readonly environmentId: EnvironmentId;
  readonly input: PreviewOpenInput;
}) => Promise<AtomCommandResult<PreviewSessionSnapshot, E>>;

/** The tab that already shows this link's artifact, moved to the link's page of it unless `stay`. */
async function findOpenArtifactTab(threadRef: ScopedThreadRef, url: string, stay: boolean) {
  const artifactId = claudeArtifactId(url);
  if (artifactId === null || !previewBridge) return null;
  const { sessions, closingTabIds, serverEpoch } = readThreadPreviewState(threadRef);
  for (const session of Object.values(sessions)) {
    const { navStatus, tabId } = session;
    if (navStatus._tag === "Idle" || claudeArtifactId(navStatus.url) !== artifactId) continue;
    if (closingTabIds.has(tabId)) continue;
    const hostedHere =
      session.runtime !== "server" ||
      rendersServerTabNatively(
        threadRef.environmentId,
        appAtomRegistry.get(primaryEnvironmentIdAtom),
        session,
      );
    if (!hostedHere) continue;
    if (stay || navStatus.url === url) return tabId;
    const moved = await previewBridge
      .navigate(previewRuntimeTabId(threadRef, serverEpoch, tabId), url)
      .then(
        () => true,
        () => false,
      );
    if (moved) return tabId;
  }
  return null;
}

export async function openUrlInPreview<E>(input: {
  readonly threadRef: ScopedThreadRef;
  readonly url: string;
  readonly openPreview: OpenPreviewMutation<E>;
  readonly profileId?: PreviewOpenInput["profileId"];
  readonly background?: boolean;
  /** Nobody clicked: leaves the user on their page, and an artifact already open where they left it. */
  readonly automatic?: boolean;
  /** From `startPanelOpen`, when the open began before this call. */
  readonly openPanel?: ReturnType<typeof startPanelOpen>;
}): Promise<AtomCommandResult<void, E | BrowserSettingsReadError>> {
  // Read before any await: a side chat pane that unmounts meanwhile drops its host mapping.
  const threadRef = rightPanelHostRef(input.threadRef);
  const automatic = input.automatic === true;
  const openPanel = automatic ? openPanelInPlace : (input.openPanel ?? startPanelOpen());
  const isArtifact = claudeArtifactId(input.url) !== null;
  if (isArtifact && !input.background) {
    const openTabId = await findOpenArtifactTab(threadRef, input.url, automatic);
    if (openTabId !== null) {
      setActivePreviewTab(threadRef, openTabId);
      openPanel(() => useRightPanelStore.getState().openBrowser(threadRef, openTabId, true));
      return AsyncResult.success(undefined);
    }
  }
  const defaults = await resolveBrowserDefaults().catch(
    (cause: unknown) => new BrowserSettingsReadError({ cause }),
  );
  if (isBrowserSettingsReadError(defaults)) {
    return AsyncResult.failure(Cause.fail(defaults));
  }
  const runtime = previewRuntimeFor(threadRef.environmentId);
  const previousActiveTabId = readThreadPreviewState(threadRef).activeTabId;
  // The server changes the active tab, not panel selection; selection changes come from the user.
  const selectedSurface = () =>
    selectSelectedRightPanelSurface(useRightPanelStore.getState().byThreadKey, threadRef)?.id ??
    null;
  const surfaceBeforeOpen = selectedSurface();
  const result = await input.openPreview({
    environmentId: threadRef.environmentId,
    input: {
      threadId: threadRef.threadId,
      url: input.url,
      viewport: defaults.viewport,
      profileId: input.profileId ?? defaults.profileId,
      ...(runtime === undefined
        ? {}
        : { runtime, zoomFactor: defaults.zoomFactor, colorScheme: defaults.appearance }),
    },
  });
  return mapAtomCommandResult(result, (snapshot) => {
    rememberPreviewUrl(threadRef, input.url);
    if (input.background) {
      updatePreviewServerSnapshot(threadRef, snapshot);
      // Restore focus unless the user picked a tab while opening this one.
      if (
        previousActiveTabId &&
        readThreadPreviewState(threadRef).activeTabId === snapshot.tabId &&
        selectedSurface() === surfaceBeforeOpen
      ) {
        setActivePreviewTab(threadRef, previousActiveTabId);
      }
      return;
    }
    applyPreviewServerSnapshot(threadRef, snapshot);
    openPanel(() =>
      useRightPanelStore.getState().openBrowser(threadRef, snapshot.tabId, isArtifact),
    );
  });
}

export async function openFileInPreview<AssetError, PreviewError>(input: {
  readonly threadRef: ScopedThreadRef;
  readonly filePath: string;
  readonly workspaceRoot: string | undefined;
  readonly httpBaseUrl: string;
  readonly createAssetUrl: (input: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly resource: AssetResource };
  }) => Promise<AtomCommandResult<AssetCreateUrlResult, AssetError>>;
  readonly openPreview: OpenPreviewMutation<PreviewError>;
}): Promise<
  AtomCommandResult<
    void,
    AssetError | PreviewError | BrowserPreviewUnavailableError | BrowserSettingsReadError
  >
> {
  if (!isPreviewAvailableFor(input.threadRef.environmentId)) {
    return AsyncResult.failure(
      Cause.fail(
        new BrowserPreviewUnavailableError({
          message: (await getMessages())(
            msg("The integrated browser is unavailable in this runtime."),
          ),
        }),
      ),
    );
  }
  const hostRef = rightPanelHostRef(input.threadRef);
  const openPanel = startPanelOpen();
  const insideWorkspace =
    mediaFileReference(input.filePath, input.workspaceRoot).relativePath !== undefined;
  const assetResult = await input.createAssetUrl({
    environmentId: input.threadRef.environmentId,
    input: {
      resource: {
        _tag: insideWorkspace ? "workspace-file" : "media-file",
        threadId: input.threadRef.threadId,
        path: input.filePath,
      },
    },
  });
  if (assetResult._tag === "Failure") {
    return AsyncResult.failure(assetResult.cause);
  }
  const assetUrl = resolveAssetUrl(input.httpBaseUrl, assetResult.value.relativeUrl);
  if (assetUrl === null) {
    return AsyncResult.failure(
      Cause.die(new Error("The environment returned an invalid asset URL.")),
    );
  }
  return openUrlInPreview({
    threadRef: hostRef,
    url: assetUrl,
    openPreview: input.openPreview,
    openPanel,
  });
}
