import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import {
  threadErrorText,
  type ThreadSyncError,
  visibilityParentKey,
} from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Option from "effect/Option";
import { Link, Navigate, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";

import ChatView from "./ChatView";
import { PoppedOutThreadState } from "./ThreadPopoutHost";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { BackgroundThreadContext, HiddenThreadContext } from "./chat/backgroundThread";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { PaneDividers, SessionDim } from "./chat/PaneControls";
import { layOutPanes, withRatio } from "./chat/paneLayout";
import {
  closeSession,
  SessionDropTarget,
  SessionPaneContext,
  SessionTab,
  showSession,
  useSessionMotion,
} from "./chat/SessionPane";
import { threadContextDropTargetProps } from "./chat/threadContextDrag";
import { Button } from "./ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { SidebarInset } from "./ui/sidebar";
import { useComposerDraftStore } from "../composerDraftStore";
import {
  ComposerHandleContext,
  type ComposerHandleRef,
  useComposerHandleContext,
} from "../composerHandleContext";
import { isElectron } from "../env";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useStableCallback } from "../hooks/useStableCallback";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import {
  followRoute,
  retarget,
  type SessionSlot,
  slotOf,
  updateSessionSplit,
  useSessionSplitStore,
} from "../sessionSplitStore";
import { useSidebarPendingFileDropStore } from "../sidebarPendingFileDropStore";
import { useThreadPopout } from "../threadPopoutStore";
import { useAnyEnvironmentHiding, useQuietThreadShell } from "../state/entities";
import { environmentUnreachableAtom } from "../state/presentation";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells, threadFamilies, useEnvironmentThread } from "../state/threads";
import {
  buildThreadRouteParams,
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRenderState,
  type ThreadRouteRenderState,
  type ThreadRouteTarget,
} from "../threadRoutes";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";

/**
 * Keeps the family of an open thread the shell leaves out (an older settled thread) in the shell
 * rows until the route leaves it, so every reader of its shell row finds it.
 */
export function useOpenThreadFamily(threadRef: ScopedThreadRef | null, missing: boolean) {
  const key = threadRef === null ? null : scopedThreadKey(threadRef);
  // Sticks to the route thread, so the row the family brings in does not release it.
  const [mountedKey, setMountedKey] = useState<string | null>(null);
  const nextKey = missing || mountedKey === key ? key : null;
  if (nextKey !== mountedKey) setMountedKey(nextKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the open thread's family in the thread family registry until the route leaves it
  useEffect(() => {
    const ref = mountedKey === null ? null : parseScopedThreadKey(mountedKey);
    if (ref === null) return;
    return threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId);
  }, [mountedKey]);
}

/**
 * The load error of an unloaded thread, or null. Each retry clears the error while it runs, so
 * the failure stays until a retry succeeds or the thread changes.
 */
export function useThreadLoadFailure(
  threadRef: ScopedThreadRef | null,
  renderState: ThreadRouteRenderState,
  error: Option.Option<ThreadSyncError>,
): ThreadSyncError | null {
  const key = threadRef === null ? null : scopedThreadKey(threadRef);
  const [last, setLast] = useState<{ key: string; error: ThreadSyncError } | null>(null);
  const next =
    renderState === "failed" && key !== null && Option.isSome(error)
      ? last?.key === key && last.error.message === error.value.message
        ? last
        : { key, error: error.value }
      : renderState === "loading" && last?.key === key
        ? last
        : null;
  if (next !== last) setLast(next);
  return next?.error ?? null;
}

/**
 * The route's session, and the ones the user put beside it, each a whole ChatView. Rendered by the
 * `_chat` layout, since an element only survives a route swap when the same parent renders it.
 * `background` keeps them mounted, inert and in place under Settings or Usage.
 */
export function ThreadRouteView({
  target,
  background = false,
}: {
  target: ThreadRouteTarget;
  background?: boolean;
}) {
  const router = useRouter();
  const [area, setArea] = useState<HTMLElement | null>(null);
  const stored = useSessionSplitStore((state) => state.split);
  const split = followRoute(stored, target);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records which session the route gave focus, for the sidebar and the next session opened
  useLayoutEffect(() => {
    if (split !== stored) useSessionSplitStore.setState({ split });
  }, [split, stored]);
  const small = useMediaQuery("max-md");
  const several = split.slots.length > 1 && !small;
  const together = several && split.expanded !== true;
  const layout = together ? split.layout : split.focusedId;
  const { dividers, variables, styleOf, isAtEdge } = layOutPanes(layout, {}, 1);
  useSessionMotion(area, layout);
  const leave = (id: string, to: ScopedThreadRef | null) => {
    const next = to && ({ kind: "server", threadRef: to } as const);
    if (next === null || slotOf(split, next)) void closeSession(router, id);
    else updateSessionSplit((current) => retarget(current, id, next));
  };
  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={background}
    >
      <div
        ref={setArea}
        data-session-area
        className="relative min-h-0 flex-1 overflow-hidden"
        style={variables as CSSProperties}
        {...threadContextDropTargetProps("panel")}
      >
        {split.slots.map((slot) =>
          together || slot.id === split.focusedId ? (
            <SessionFrame
              key={slot.id}
              slot={slot}
              several={several}
              expanded={split.expanded === true}
              focused={slot.id === split.focusedId}
              background={background}
              style={styleOf(slot.id)}
              atTop={isAtEdge(slot.id, "top")}
              atLeft={isAtEdge(slot.id, "left")}
              atRight={isAtEdge(slot.id, "right")}
              onLeave={leave}
            />
          ) : null,
        )}
        <PaneDividers
          dividers={dividers}
          onRatio={(path, ratio) =>
            updateSessionSplit((current) => ({
              ...current,
              layout: withRatio(current.layout, path, ratio),
            }))
          }
        />
        {area ? <SessionDropTarget area={area} /> : null}
      </div>
    </SidebarInset>
  );
}

/** The width from which a session's side panel has room beside its chat. */
const NARROW_SESSION_PX = 720;

/** The app's own controls meet a session only in the window's top corners. */
const clearOf = (left: boolean, right: boolean) => ({
  ...(left ? undefined : { "--workspace-titlebar-content-left": "0.75rem" }),
  ...(right
    ? undefined
    : {
        "--workspace-controls-right": "0.75rem",
        "--workspace-native-controls-inset": "0px",
      }),
});

function SessionFrame(props: {
  readonly slot: SessionSlot;
  readonly several: boolean;
  readonly expanded: boolean;
  readonly focused: boolean;
  readonly background: boolean;
  readonly style: CSSProperties | undefined;
  readonly atTop: boolean;
  readonly atLeft: boolean;
  readonly atRight: boolean;
  readonly onLeave: (id: string, to: ScopedThreadRef | null) => void;
}) {
  const { slot, several, expanded, focused, background, atTop } = props;
  const router = useRouter();
  const [narrow, setNarrow] = useState(false);
  const [composer] = useState(createSessionComposer);
  const appComposerRef = useComposerHandleContext();
  const frameRef = useRef<HTMLElement | null>(null);
  const pressed = useRef(false);
  const led = useRef(focused);
  const attach = (frame: HTMLElement) => {
    frameRef.current = frame;
    return observeResize(frame, (entries) => {
      const width = entries.at(-1)?.contentRect.width ?? 0;
      if (width > 0) setNarrow(width < NARROW_SESSION_PX);
    });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- makes the focused session's message box the app's, and puts focus in it unless a press in the session chose otherwise
  useLayoutEffect(() => {
    const tookFocus = focused && !led.current;
    led.current = focused;
    if (!focused) return;
    const chosen = pressed.current || frameRef.current?.contains(document.activeElement) === true;
    pressed.current = false;
    const release = composer.lead(appComposerRef);
    if (tookFocus && !chosen && !window.matchMedia("(pointer: coarse)").matches) {
      composer.ref.current?.focusAtEnd();
    }
    return release;
  }, [focused, composer, appComposerRef]);
  const focus = () => {
    if (!focused) void showSession(router, slot.target, true);
  };
  const session = several ? { id: slot.id, focused, expanded, narrow } : null;
  return (
    <section
      ref={attach}
      data-session-pane={slot.id}
      data-session-rest={several && !focused ? "" : undefined}
      className={cn(
        "absolute flex min-h-0 min-w-0 flex-col bg-background",
        // Makes the frame the box its fixed title bar controls are placed in.
        several && "overflow-hidden contain-layout",
      )}
      style={{
        ...props.style,
        ...(several ? clearOf(atTop && props.atLeft, atTop && props.atRight) : undefined),
        ...(session?.narrow ? { "--chat-side-space": "1.25rem" } : undefined),
      }}
      onPointerDownCapture={() => {
        pressed.current = !focused;
        focus();
      }}
      onFocusCapture={focus}
    >
      <SessionPaneContext value={session}>
        <ComposerHandleContext value={composer.ref}>
          <BackgroundThreadContext value={background || !focused}>
            <HiddenThreadContext value={background}>
              <ThreadPane
                target={slot.target}
                background={background}
                onLeave={several ? (to) => props.onLeave(slot.id, to) : undefined}
                followsRoute={focused}
              />
            </HiddenThreadContext>
          </BackgroundThreadContext>
        </ComposerHandleContext>
      </SessionPaneContext>
      {session ? <SessionDim shown={!focused} /> : null}
    </section>
  );
}

/** One session's composer handle, which is also the app's while the session leads. */
function createSessionComposer() {
  let handle: ChatComposerHandle | null = null;
  let app: ComposerHandleRef | null = null;
  const ref: ComposerHandleRef = {
    get current() {
      return handle;
    },
    set current(next) {
      handle = next;
      if (app) app.current = next;
    },
  };
  return {
    ref,
    lead: (appRef: ComposerHandleRef | null) => {
      app = appRef;
      if (app) app.current = handle;
      return () => {
        if (app?.current === handle) app.current = null;
        app = null;
      };
    },
  };
}

/**
 * Unkeyed so navigating between server threads reuses one ChatView. Draft promotion runs in the
 * draft store; this only follows the redirect it leaves behind. With other sessions on screen,
 * `onLeave` takes the place of leaving the route.
 */
function ThreadPane({
  target,
  background,
  onLeave,
  followsRoute,
}: {
  target: ThreadRouteTarget;
  background: boolean;
  onLeave: ((to: ScopedThreadRef | null) => void) | undefined;
  followsRoute: boolean;
}) {
  const navigate = useNavigate();
  const leaveStable = useStableCallback((to: ScopedThreadRef | null) => onLeave?.(to));
  const onLeaveStable = onLeave ? leaveStable : undefined;
  // Matches still name the thread being left while a navigation away from it loads.
  const navigating = useRouterState({ select: (state) => state.isLoading });
  const draftId = target.kind === "draft" ? target.draftId : null;
  const draftSession = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const draftRedirect = useComposerDraftStore((store) =>
    draftId === null ? null : store.getPromotedDraftRedirect(draftId),
  );
  const serverThreadRef = target.kind === "server" ? target.threadRef : null;
  const serverThreadShell = useQuietThreadShell(serverThreadRef);
  // One view per thread: its own window has the chat, so this one offers the way back.
  const poppedOut = useThreadPopout(serverThreadRef) !== undefined;
  const shellStatus = useEnvironmentShellStatus(serverThreadRef?.environmentId ?? null);
  const environmentUnreachable = useAtomValue(
    environmentUnreachableAtom(serverThreadRef?.environmentId ?? null),
  );
  const bootstrapComplete = isThreadRouteSnapshotAuthoritative(shellStatus);
  const draftThread = useComposerDraftStore((store) =>
    serverThreadRef ? store.getDraftThreadByRef(serverThreadRef) : null,
  );
  // Reached from the sidebar before finalize, the thread still has its draft.
  const serverThreadDraftId = useComposerDraftStore((store) =>
    serverThreadRef ? store.getDraftIdByRef(serverThreadRef) : null,
  );
  // The ChatView that carried a draft keeps its key through the redirect to its thread, and only
  // until the route leaves that thread, so later visits reuse the shared unkeyed ChatView.
  const [handoffKey, setHandoffKey] = useState<{ threadKey: string; key: string } | null>(null);
  const nextHandoffKey =
    draftId !== null && draftSession === null && draftRedirect
      ? handoffKey?.key === draftId
        ? handoffKey
        : { threadKey: scopedThreadKey(draftRedirect), key: draftId }
      : serverThreadRef && handoffKey?.threadKey === scopedThreadKey(serverThreadRef)
        ? handoffKey
        : serverThreadRef && serverThreadDraftId
          ? { threadKey: scopedThreadKey(serverThreadRef), key: serverThreadDraftId }
          : null;
  if (nextHandoffKey !== handoffKey) {
    setHandoffKey(nextHandoffKey);
  }
  // Until the shell lists the thread, its own load (HTTP, then the socket)
  // decides whether it exists. Read only then: once listed, ChatView keeps
  // this stream open and its updates need not re-render the route.
  const unlistedThreadRef =
    target.kind === "server" && serverThreadShell === null && draftThread === null
      ? target.threadRef
      : null;
  const unlistedThreadDetail = useEnvironmentThread(
    unlistedThreadRef?.environmentId ?? null,
    unlistedThreadRef?.threadId ?? null,
  );
  useOpenThreadFamily(serverThreadRef, bootstrapComplete && unlistedThreadRef !== null);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const unlistedThread = Option.getOrNull(Option.map(unlistedThreadDetail.data, (p) => p.thread));
  const unlistedParentKey =
    unlistedThreadRef === null || unlistedThread === null
      ? null
      : visibilityParentKey(unlistedThreadRef.environmentId, unlistedThread);
  const unlistedParentShell = useQuietThreadShell(
    unlistedParentKey === null ? null : parseThreadKey(unlistedParentKey),
  );
  const hidingAnywhere = useAnyEnvironmentHiding();
  const draftRedirectShell = useQuietThreadShell(draftRedirect ?? null);
  const hiddenByTagFilter = serverThreadRef !== null && hiddenKeys.has(threadKey(serverThreadRef));
  // Cached detail can predate a tag or an archive, so while hiding an off-shell thread opens only
  // as the child of a loaded, visible parent (lineage never changes); anything else stays closed.
  const offShellBlocked =
    hidingAnywhere &&
    unlistedThreadRef !== null &&
    !(
      unlistedParentKey !== null &&
      unlistedParentShell !== null &&
      !hiddenKeys.has(unlistedParentKey)
    );
  const renderState = resolveThreadRouteRenderState({
    bootstrapComplete,
    serverThreadExists: serverThreadShell !== null,
    serverThreadDeleted: serverThreadShell?.deletedAt != null,
    unlistedThreadDetail,
    draftThreadExists: draftThread !== null,
    environmentUnreachable,
  });
  const loadFailure = useThreadLoadFailure(
    unlistedThreadRef,
    renderState,
    unlistedThreadDetail.error,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending file drops and navigates the router home once a server thread is confirmed missing
  useEffect(() => {
    if (target.kind !== "server" || !bootstrapComplete) {
      return;
    }
    if (renderState === "missing") {
      const { clearPendingFileDropsForThread } = useSidebarPendingFileDropStore.getState();
      clearPendingFileDropsForThread(target.threadRef);
      // A navigation under way, such as archive opening the project's draft, is not replaced.
      if (!background && !navigating) {
        if (onLeaveStable) onLeaveStable(null);
        else void navigate({ to: "/", replace: true });
      }
    }
  }, [background, bootstrapComplete, navigate, navigating, onLeaveStable, renderState, target]);

  const goHome = onLeaveStable ? (
    <LeaveSession to={null} onLeave={onLeaveStable} />
  ) : (
    <Navigate to="/" replace />
  );
  const goTo = (threadRef: ScopedThreadRef) =>
    onLeaveStable && !followsRoute ? (
      <LeaveSession to={threadRef} onLeave={onLeaveStable} />
    ) : (
      <Navigate to="/$environmentId/$threadId" params={buildThreadRouteParams(threadRef)} replace />
    );

  let view: React.ReactNode = null;
  let redirect: React.ReactNode = null;
  let chat = false;
  if (target.kind === "draft") {
    if (
      draftSession &&
      hiddenKeys.has(
        threadKey({ environmentId: draftSession.environmentId, threadId: draftSession.threadId }),
      )
    ) {
      // A draft whose thread is already live and hidden (mid-promotion): never mount it.
      redirect = goHome;
    } else if (draftSession) {
      chat = true;
      view = (
        <ChatView
          key={target.draftId}
          draftId={target.draftId}
          environmentId={draftSession.environmentId}
          threadId={draftSession.threadId}
          routeKind="draft"
          forceExpandedMobileComposer
        />
      );
    } else if (draftRedirect && hiddenKeys.has(threadKey(draftRedirect))) {
      // Back to a promoted draft whose thread is now hidden: never mount it.
      redirect = goHome;
    } else if (draftRedirect && hidingAnywhere && draftRedirectShell === null) {
      // While hiding, a thread outside the live list is judged by the server route, unmounted here.
      redirect = goTo(draftRedirect);
    } else if (draftRedirect) {
      // Same slot and key as the server route renders, so the swap keeps this instance.
      chat = true;
      view = (
        <ChatView
          key={target.draftId}
          environmentId={draftRedirect.environmentId}
          threadId={draftRedirect.threadId}
          routeKind="server"
        />
      );
      redirect = goTo(draftRedirect);
    } else {
      redirect = goHome;
    }
  } else if (renderState === "unreachable" || (offShellBlocked && environmentUnreachable)) {
    view = <UnreachableEnvironmentState />;
  } else if (hiddenByTagFilter) {
    redirect = goHome;
  } else if (loadFailure !== null) {
    view = <ThreadLoadFailedState error={loadFailure} />;
  } else if (offShellBlocked) {
    // Before the shell bootstraps, a listed visible thread can still look off-shell.
    if (bootstrapComplete && unlistedThread !== null) redirect = goHome;
  } else if (poppedOut) {
    view = (
      <>
        {isElectron && !onLeave ? <WorkspacePageHeader electron /> : null}
        <PoppedOutThreadState threadRef={target.threadRef} />
      </>
    );
  } else if (renderState === "ready" || (renderState === "loading" && serverThreadShell !== null)) {
    chat = true;
    view = (
      <ChatView
        key={nextHandoffKey?.key}
        environmentId={target.threadRef.environmentId}
        threadId={target.threadRef.threadId}
        routeKind="server"
      />
    );
  }

  return (
    <>
      {onLeave && !chat ? <SessionTitleBar title={serverThreadShell?.title} /> : null}
      {view}
      {background ? null : redirect}
    </>
  );
}

/** Closes a session, or shows the thread its draft became, without taking the route along. */
function LeaveSession(props: {
  readonly to: ScopedThreadRef | null;
  readonly onLeave: (to: ScopedThreadRef | null) => void;
}) {
  const { to, onLeave } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- changes the split view once this session's thread is gone or promoted, as Navigate does for the route
  useEffect(() => onLeave(to), [to, onLeave]);
  return null;
}

/** The title bar of a session that has no chat to show, so it can still be moved and closed. */
function SessionTitleBar({ title }: { readonly title: string | undefined }) {
  const gt = useGT();
  return (
    <header
      className={cn(
        "flex h-[var(--workspace-topbar-height)] shrink-0 items-center border-b border-border/60 px-3",
        isElectron && "drag-region",
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
      )}
    >
      <SessionTab>
        <h2 className="min-w-0 truncate text-sm font-medium">{title ?? gt`Thread`}</h2>
      </SessionTab>
    </header>
  );
}

function ThreadLoadFailedState({ error }: { error: ThreadSyncError }) {
  const messages = useMessages();
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>
          <T>Could not load this thread</T>
        </EmptyTitle>
        <EmptyDescription>{threadErrorText(error, messages)}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function UnreachableEnvironmentState() {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>
          <T>Thread unavailable</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>This thread is on an environment this app is not connected to.</T>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button render={<Link to="/settings/connections" />} size="sm">
          <T>Open Environments</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
