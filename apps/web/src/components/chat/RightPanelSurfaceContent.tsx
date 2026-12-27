import { useGT, useMessages } from "gt-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { EditorId } from "@t3tools/contracts/editor";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import type { IssueTrackerKind } from "@t3tools/contracts/issue";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import type { ProjectScript } from "@t3tools/contracts/project";
import type {
  ThreadLinkedPullRequest,
  ThreadPullRequestLink,
} from "@t3tools/contracts/threadPullRequest";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Maximize2Icon, MinusIcon, XIcon } from "lucide-react";
import { type CSSProperties, lazy, Suspense, use, useState } from "react";
import { LinkedThreadPane } from "./LinkedThreadPane";
import SideThreadPane from "./SideThreadPane";
import {
  closePane,
  expandPane,
  FloatingPaneResizer,
  minimizePane,
  PaneDividers,
  PaneHeader,
  useFloatingSize,
} from "./PaneControls";
import {
  CHAT_PANE,
  defaultLayout,
  fitLayout,
  type FloatingPanes,
  hasPane,
  layOutPanes,
  type PaneCorner,
  type PaneNode,
  withRatio,
} from "./paneLayout";
import { ThreadSubagentsPanel } from "./ThreadSubagentsPanel";
import type { ComposerImageAttachment, DraftId } from "../../composerDraftStore";
import type { ShortcutMatchContext } from "../../keybindings";
import { trackRequiredChunkLoad } from "../../lib/chunkReloadGuard";
import { lazyPanel } from "../../lib/lazyPanel";
import { observeResize } from "../../lib/observeResize";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { cn } from "../../lib/utils";
import { setActivePreviewTab, useThreadPreviewState } from "../../previewStateStore";
import {
  type FileTabMode,
  focusRightPanelPane,
  type RightPanelSurface,
  useRightPanelStore,
} from "../../rightPanelStore";
import { useQuietThreadShellSelector } from "../../state/entities";
import { Button } from "../ui/button";
import {
  PersistentThreadTerminalPanel,
  type PersistentThreadTerminalPanelProps,
} from "../PersistentThreadTerminals";
import { IssueGlyph } from "../issue/issuePresentation";
import { getConfiguredPreviewUrls } from "../preview/previewEmptyStateLogic";
import { pullRequestPanelContext } from "../pullRequest/pullRequestDetail.logic";
import { PullRequestDetailGhost } from "../pullRequest/PullRequestGhosts";
import { PullRequestsUnavailableState } from "../pullRequest/PullRequestsUnavailableState";
import {
  PanelTitleActionsContext,
  PanelTitleShownContext,
  selectSideChatTabTitle,
  surfaceTitle,
} from "../RightPanelTabs";
import { isOfficeDocumentSurface, keptDocumentSurfaceIds } from "./rightPanelKeptDocuments.logic";
import {
  IssueDetailPanel,
  loadPullRequestDetailPanel,
  ThreadPullRequestsPanel,
} from "./rightPanelSurfacePreload";

const PreviewPanel = lazyPanel(async () => ({
  default: (await import("../preview/PreviewPanel")).PreviewPanel,
}));
const DiffPanel = lazyPanel(() => import("../DiffPanel"));
const DevicePanel = lazyPanel(async () => ({
  default: (await import("../device/DevicePanel")).DevicePanel,
}));
const FilePreviewPanel = lazyPanel(() => import("../files/FilePreviewPanel"));
const PullRequestDetailPanel = lazy(() => trackRequiredChunkLoad(loadPullRequestDetailPanel));

type RightPanelTerminalProps = Omit<
  PersistentThreadTerminalPanelProps,
  "visible" | "threadRef" | "surface"
>;

interface RightPanelPullRequestProps {
  readonly capabilityKnown: boolean;
  readonly supported: boolean;
  readonly projectId: ProjectId | null;
  readonly pullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly linkedPullRequest: ThreadLinkedPullRequest | null;
  readonly branchPullRequest: ThreadLinkedPullRequest | null | undefined;
  readonly onBack: (() => void) | undefined;
}

interface RightPanelFileProps {
  readonly onAttachFile?: ((readFile: () => Promise<File>) => Promise<void>) | undefined;
  readonly projectId?: ProjectId | undefined;
  readonly projectName: string | null;
  readonly workspaceRoot: string | undefined;
  readonly availableEditors: ReadonlyArray<EditorId>;
  readonly pendingSurfaceIds: ReadonlySet<string>;
  readonly onOpenFile: (relativePath: string, tabMode?: FileTabMode) => void;
  readonly onPendingChange: (relativePath: string, pending: boolean) => void;
}

interface RightPanelSurfaceContentProps {
  readonly surface: RightPanelSurface | null;
  /** Every open tab of this panel; a kept document leaves when its tab closes. */
  readonly surfaces: ReadonlyArray<RightPanelSurface>;
  readonly activeSurfaceId: string | null;
  readonly threadRef: ScopedThreadRef;
  /** Null for a new thread that has no server thread yet. */
  readonly serverThreadRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly visible: boolean;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly previewScripts: ReadonlyArray<ProjectScript> | undefined;
  readonly workspaceMutationId: string | null;
  /** What the diff is read under, as the Changes totals are; see `useWorkspaceRevision`. */
  readonly workspaceRevision: string | null;
  readonly getShortcutContext: () => ShortcutMatchContext;
  readonly onSendAnnotation: (
    annotation: PreviewAnnotationPayload,
    image: ComposerImageAttachment | null,
  ) => void;
  readonly onCloseSurface: (surface: RightPanelSurface) => void;
  readonly terminal: RightPanelTerminalProps;
  readonly pullRequest: RightPanelPullRequestProps;
  readonly issuesSupported: boolean;
  readonly files: RightPanelFileProps;
  readonly sideChatParentPanel: SideChatParentPanel;
  readonly onBackToSubagents?: (() => void) | undefined;
  readonly onOpenInMainView?:
    | ((surface: Extract<RightPanelSurface, { kind: "thread" | "linked-thread" }>) => void)
    | undefined;
}

type FilePanelSurface = Extract<RightPanelSurface, { kind: "files" | "file" }>;

const isAttachmentSurface = (surface: FilePanelSurface): boolean =>
  surface.kind === "file" && surface.attachment !== undefined;

interface SplitViewProps extends RightPanelSurfaceContentProps {
  readonly paneIds: ReadonlyArray<string> | undefined;
  readonly terminalLabelsById: ReadonlyMap<string, string>;
  /** Where the user put the panes, if they moved any. */
  readonly layout: PaneNode | undefined;
  readonly floating: FloatingPanes | undefined;
  /** Panes can leave the panel: false in a sheet, a pop-out or a maximized panel. */
  readonly canArrange: boolean;
  /** The panes share the whole workspace with the chat, instead of the panel beside it. */
  readonly free: boolean;
}

/** The panel width from which panes go side by side. */
const WIDE_PANEL_PX = 768;

/** The selected tab, or a split view's tabs, each a pane placed by the layout. */
export function RightPanelSurfaceContent(props: SplitViewProps) {
  const { surface, surfaces, threadRef, free, floating } = props;
  const [wide, setWide] = useState(false);
  const measureWidth = (element: HTMLDivElement) =>
    observeResize(element, (entries) => {
      const width = entries.at(-1)?.contentRect.width ?? 0;
      if (width > 0) setWide(width >= WIDE_PANEL_PX);
    });
  if (surface === null) return <SurfacePane {...props} />;
  const shown = (props.paneIds ?? []).flatMap(
    (id) => surfaces.find((entry) => entry.id === id) ?? [],
  );
  const split = shown.length > 1 && shown.includes(surface);
  const panes = split ? shown : [surface];
  const ids = panes.map(({ id }) => id);
  const layout =
    props.layout === undefined
      ? defaultLayout(ids, wide)!
      : free
        ? props.layout
        : fitLayout(props.layout, ids, wide)!;
  const { dividers, variables, styleOf } = layOutPanes(layout, free ? floating : undefined);
  return (
    <div
      ref={measureWidth}
      className={cn("flex min-h-0 flex-1 flex-col", !free && "relative")}
      // The panel starts below the title bar, so its panes leave no room for one.
      style={free ? undefined : ({ ...variables, "--pane-top": "0px" } as CSSProperties)}
      data-pane-wide={wide ? "" : undefined}
    >
      {panes.map((pane) => (
        <Pane
          {...props}
          // One tab shown alone keeps its pane, and the documents behind it, as the tab changes.
          key={split ? pane.id : "single"}
          pane={pane}
          split={split}
          corner={free ? floating?.[pane.id] : undefined}
          style={styleOf(pane.id)}
        />
      ))}
      {/* With the chat's place unknown here, a new ratio would drop it from the layout. */}
      {free || !hasPane(props.layout, CHAT_PANE) ? (
        <PaneDividers
          dividers={dividers}
          onRatio={(path, ratio) =>
            useRightPanelStore
              .getState()
              .setPaneLayout(threadRef, withRatio(layout, path, ratio), floating)
          }
        />
      ) : null}
    </div>
  );
}

function Pane({
  pane,
  split,
  corner,
  style,
  ...props
}: SplitViewProps & {
  readonly pane: RightPanelSurface;
  readonly split: boolean;
  readonly corner: PaneCorner | undefined;
  readonly style: CSSProperties | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { threadRef } = props;
  const { sessions } = useThreadPreviewState(threadRef);
  const float = useFloatingSize();
  const tabBar = use(PanelTitleActionsContext);
  const [titleActions, setTitleActions] = useState<HTMLElement | null>(null);
  const threadTitle = useQuietThreadShellSelector(
    pane.kind === "thread" ? scopeThreadRef(props.environmentId, pane.threadId) : null,
    selectSideChatTabTitle,
  );
  const title = threadTitle ?? surfaceTitle(pane, sessions, props.terminalLabelsById, messages);
  const headed = split || props.free;
  const focused = pane.id === props.surface?.id;
  const focusPane = () => {
    if (!focusRightPanelPane(threadRef, pane.id)) return;
    if (pane.kind === "preview" && pane.resourceId) setActivePreviewTab(threadRef, pane.resourceId);
  };
  return (
    <section
      {...(headed
        ? { "aria-label": title, "data-right-panel-pane": focused ? "focused" : "" }
        : undefined)}
      data-pane-id={pane.id}
      data-pane-floating={corner}
      className={cn(
        "absolute flex min-h-0 min-w-0 flex-col bg-background",
        corner && "z-10 rounded-lg border border-border p-1 shadow-lg",
      )}
      style={corner ? { ...float.style, ...style } : style}
      onPointerDownCapture={focusPane}
      onFocusCapture={focusPane}
    >
      {headed ? (
        <PaneHeader threadRef={threadRef} paneId={pane.id} title={title} focused={focused}>
          <div ref={setTitleActions} className="flex shrink-0 items-center gap-1 empty:hidden" />
          {!props.canArrange ? null : corner ? (
            <Button
              aria-label={gt`Expand ${{ title }}`}
              size="icon-xs"
              variant="ghost-muted"
              onClick={() => expandPane(threadRef, pane.id)}
            >
              <Maximize2Icon className="size-3" />
            </Button>
          ) : (
            <Button
              aria-label={gt`Minimize ${{ title }}`}
              size="icon-xs"
              variant="ghost-muted"
              onClick={(event) => minimizePane(threadRef, pane.id, event.currentTarget)}
            >
              <MinusIcon className="size-3" />
            </Button>
          )}
          <Button
            aria-label={split ? gt`Remove ${{ title }} from split view` : gt`Hide ${{ title }}`}
            size="icon-xs"
            variant="ghost-muted"
            onClick={() => closePane(threadRef, pane.id)}
          >
            <XIcon className="size-3" />
          </Button>
        </PaneHeader>
      ) : null}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <PanelTitleActionsContext value={headed ? titleActions : tabBar}>
          <PanelTitleShownContext value={headed}>
            <SurfacePane {...props} surface={pane} surfaces={split ? [pane] : props.surfaces} />
          </PanelTitleShownContext>
        </PanelTitleActionsContext>
      </div>
      {corner ? (
        <FloatingPaneResizer corner={corner} size={float.size} setSize={float.setSize} />
      ) : null}
    </section>
  );
}

/**
 * The selected tab's content, and behind it the file panels of recently selected Office
 * documents. Their viewer parses and lays out the whole file, so a document that unmounted on
 * every tab switch would start over each time the reader came back to it.
 */
function SurfacePane(props: RightPanelSurfaceContentProps) {
  const { surface, files } = props;
  const scope = scopedThreadKey(props.threadRef);
  const [kept, setKept] = useState<{ scope: string; ids: ReadonlyArray<string> }>({
    scope,
    ids: [],
  });
  const keptIds = keptDocumentSurfaceIds(
    kept.scope === scope ? kept.ids : [],
    props.surfaces,
    surface?.id ?? null,
  );
  if (kept.scope !== scope || kept.ids !== keptIds) setKept({ scope, ids: keptIds });
  const keptSurfaces = keptIds.flatMap((id) => {
    const open = props.surfaces.find((candidate) => candidate.id === id);
    return open && isOfficeDocumentSurface(open) ? [open] : [];
  });
  const activeFile = surface?.kind === "files" || surface?.kind === "file" ? surface : null;
  const keptWorkspace = keptSurfaces.filter((candidate) => !isAttachmentSurface(candidate));
  // Workspace file tabs share one panel, which shows the selected one or else the last document.
  const workspaceSurface =
    files.projectName === null || !files.workspaceRoot
      ? null
      : activeFile && !isAttachmentSurface(activeFile)
        ? activeFile
        : (keptWorkspace[0] ?? null);
  const keptAttachments = keptSurfaces.filter(isAttachmentSurface);
  const attachmentSurfaces =
    activeFile && isAttachmentSurface(activeFile) && !keptIds.includes(activeFile.id)
      ? [...keptAttachments, activeFile]
      : keptAttachments;
  // Ordered by key: React moves the nodes of keyed children that change order, and a moved
  // scroller starts over.
  const panels = [...(workspaceSurface ? [workspaceSurface] : []), ...attachmentSurfaces]
    .map((panel) => {
      const attachment = panel.kind === "file" ? panel.attachment : undefined;
      return {
        panel,
        attachment,
        key: `${props.environmentId}:${
          attachment ? `attachment:${attachment.id}` : files.workspaceRoot
        }`,
      };
    })
    .toSorted((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  return (
    <>
      <SelectedSurface key="selected" {...props} />
      {panels.map(({ panel, attachment, key }) => {
        const shown = panel.id === surface?.id;
        return (
          // The wrapper is there for every file panel, shown or not, so keeping a document
          // never moves the selected tab's subtree.
          <div
            key={key}
            data-right-panel-kept-surface
            inert={!shown}
            className={
              shown
                ? "contents"
                : // Same box as when shown: a viewer that measured zero would lay out again.
                  "pointer-events-none invisible absolute inset-0 flex flex-col overflow-hidden"
            }
          >
            <Suspense fallback={null}>
              <FilePanel
                {...props}
                surface={panel}
                shown={shown}
                keptDocumentPaths={
                  attachment
                    ? undefined
                    : keptWorkspace.map((candidate) => candidate.relativePath).toSorted()
                }
              />
            </Suspense>
          </div>
        );
      })}
    </>
  );
}

function FilePanel(
  props: RightPanelSurfaceContentProps & {
    readonly surface: FilePanelSurface;
    readonly shown: boolean;
    readonly keptDocumentPaths: ReadonlyArray<string> | undefined;
  },
) {
  const { surface, files, threadRef, shown } = props;
  const attachment = surface.kind === "file" ? surface.attachment : undefined;
  // A panel nobody sees does not refetch on every workspace change; it catches up when shown.
  const [workspaceMutationId, setWorkspaceMutationId] = useState(props.workspaceMutationId);
  if (shown && workspaceMutationId !== props.workspaceMutationId) {
    setWorkspaceMutationId(props.workspaceMutationId);
  }
  return (
    <FilePreviewPanel
      environmentId={props.environmentId}
      cwd={files.workspaceRoot ?? ""}
      projectName={files.projectName ?? ""}
      projectId={files.projectId}
      threadRef={threadRef}
      composerDraftTarget={props.composerDraftTarget}
      keybindings={props.keybindings}
      availableEditors={files.availableEditors}
      openInShortcutEnabled={props.visible && shown}
      relativePath={surface.kind === "file" ? surface.relativePath : null}
      {...(attachment ? { attachment } : {})}
      keptDocumentPaths={props.keptDocumentPaths}
      revealLine={surface.kind === "file" ? (surface.revealLine ?? null) : null}
      revealRequestId={surface.kind === "file" ? surface.revealRequestId : 0}
      onOpenFile={files.onOpenFile}
      onAttachFile={files.onAttachFile}
      onNavigateFolder={(relativePath, folderTrail, keepSource) =>
        useRightPanelStore
          .getState()
          .navigateFolder(threadRef, surface.id, relativePath, folderTrail, keepSource)
      }
      folderTrail={surface.folderTrail}
      onPendingChange={files.onPendingChange}
      selectedFilePending={surface.kind === "file" && files.pendingSurfaceIds.has(surface.id)}
      workspaceMutationId={shown ? props.workspaceMutationId : workspaceMutationId}
    />
  );
}

function SelectedSurface(props: RightPanelSurfaceContentProps) {
  const { surface, threadRef, visible, onCloseSurface } = props;
  const gt = useGT();
  if (surface === null) return null;
  switch (surface.kind) {
    case "preview":
      return (
        <Suspense fallback={null}>
          <PreviewPanel
            mode="embedded"
            threadRef={threadRef}
            tabId={surface.resourceId}
            configuredUrls={getConfiguredPreviewUrls(props.previewScripts)}
            visible={visible}
            focused={props.activeSurfaceId === surface.id}
            onSendAnnotation={props.onSendAnnotation}
          />
        </Suspense>
      );
    case "terminal":
      return (
        <PersistentThreadTerminalPanel
          {...props.terminal}
          visible={visible}
          threadRef={threadRef}
          surface={surface}
        />
      );
    case "diff":
      return (
        <Suspense fallback={null}>
          <DiffPanel
            key={scopedThreadKey(threadRef)}
            mode="embedded"
            threadRef={props.serverThreadRef}
            composerDraftTarget={props.composerDraftTarget}
            workspaceMutationId={props.workspaceRevision}
            visible={visible}
          />
        </Suspense>
      );
    case "pull-request": {
      const pullRequest = props.pullRequest;
      if (!pullRequest.capabilityKnown) return <PullRequestDetailGhost />;
      if (!pullRequest.supported) {
        return (
          <PullRequestsUnavailableState
            title={gt`Pull requests unavailable`}
            error={gt`Update this environment's T3 Code server to browse pull requests.`}
          />
        );
      }
      return (
        <Suspense fallback={null}>
          <PullRequestDetailPanel
            getShortcutContext={props.getShortcutContext}
            shortcutsEnabled={visible && props.activeSurfaceId === surface.id}
            key={`${scopedThreadKey(threadRef)}:${surface.id}`}
            environmentId={
              (surface.environmentId as EnvironmentId | undefined) ?? props.environmentId
            }
            onSelectPullRequest={(reference) => {
              useRightPanelStore.getState().openPullRequest(threadRef, {
                ...(surface.environmentId === undefined
                  ? {}
                  : { environmentId: surface.environmentId }),
                projectId: reference.projectId,
                repository: reference.repository,
                number: reference.number,
                ...(reference.host ? { host: reference.host } : {}),
              });
            }}
            threadRef={threadRef}
            reference={{
              projectId: surface.projectId as ProjectId,
              ...(surface.host ? { host: surface.host } : {}),
              repository: surface.repository,
              number: surface.number,
            }}
            initialTab={surface.detailTab ?? "summary"}
            revealUrl={surface.revealUrl}
            onRevealSettled={(revealUrl) => {
              useRightPanelStore
                .getState()
                .settlePullRequestReveal(threadRef, surface.id, revealUrl);
            }}
            onTabChange={(tab) => {
              useRightPanelStore.getState().setPullRequestDetailTab(threadRef, surface.id, tab);
            }}
            context={pullRequestPanelContext(
              {
                projectId: pullRequest.projectId,
                pullRequests: pullRequest.pullRequests,
                linkedPullRequest: pullRequest.linkedPullRequest,
                branchPullRequest: pullRequest.branchPullRequest,
              },
              surface,
            )}
            composerDraftTarget={props.composerDraftTarget}
            onBack={pullRequest.onBack}
          />
        </Suspense>
      );
    }
    case "issue":
      if (!props.pullRequest.capabilityKnown) return <PullRequestDetailGhost />;
      if (!props.issuesSupported) {
        return (
          <PullRequestsUnavailableState
            icon={<IssueGlyph.issue />}
            title={gt`Issues unavailable`}
            error={gt`Update this environment's T3 Code server to browse issues.`}
          />
        );
      }
      return (
        <Suspense fallback={null}>
          <IssueDetailPanel
            key={`${surface.environmentId ?? props.environmentId}:${surface.id}`}
            environmentId={
              (surface.environmentId as EnvironmentId | undefined) ?? props.environmentId
            }
            reference={{
              projectId: surface.projectId as ProjectId,
              tracker: surface.tracker as IssueTrackerKind,
              ...(surface.host ? { host: surface.host } : {}),
              scope: surface.scope,
              key: surface.key,
            }}
            url={surface.url}
            threadRef={threadRef}
            onSelectPullRequest={(reference) => {
              useRightPanelStore.getState().openPullRequest(threadRef, {
                ...(surface.environmentId === undefined
                  ? {}
                  : { environmentId: surface.environmentId }),
                projectId: reference.projectId,
                repository: reference.repository,
                number: reference.number,
                ...(reference.host ? { host: reference.host } : {}),
              });
            }}
            onSelectIssue={({ host, ...reference }) => {
              useRightPanelStore.getState().openIssue(threadRef, {
                ...(surface.environmentId === undefined
                  ? {}
                  : { environmentId: surface.environmentId }),
                ...reference,
                ...(host ? { host } : {}),
              });
            }}
          />
        </Suspense>
      );
    case "pull-requests":
      return (
        <Suspense fallback={null}>
          <ThreadPullRequestsPanel threadRef={threadRef} />
        </Suspense>
      );
    case "subagents":
      return <ThreadSubagentsPanel key={scopedThreadKey(threadRef)} threadRef={threadRef} />;
    case "thread":
      // Not lazy: revealing a suspended tiptap editor tears down its view and crashes the composer.
      return (
        <SideThreadPane
          key={surface.id}
          parentRef={threadRef}
          surface={surface}
          parentPanel={props.sideChatParentPanel}
          onClose={() => onCloseSurface(surface)}
          onBackToSubagents={props.onBackToSubagents}
          onOpenInMainView={
            props.onOpenInMainView ? () => props.onOpenInMainView?.(surface) : undefined
          }
        />
      );
    case "linked-thread":
      return (
        <LinkedThreadPane
          key={surface.id}
          panelRef={threadRef}
          surface={surface}
          visible={visible && props.activeSurfaceId === surface.id}
          onBackToSubagents={props.onBackToSubagents}
          onOpenInMainView={
            props.onOpenInMainView ? () => props.onOpenInMainView?.(surface) : undefined
          }
          onClose={() => onCloseSurface(surface)}
        />
      );
    case "device":
      return (
        <Suspense fallback={null}>
          <DevicePanel
            mode="embedded"
            threadRef={threadRef}
            key={surface.id}
            surface={surface}
            visible={visible}
            onDismissSetup={() => {
              props.onCloseSurface(surface);
              useRightPanelStore.getState().show(threadRef);
            }}
          />
        </Suspense>
      );
    case "files":
    case "file":
      return null;
  }
}
