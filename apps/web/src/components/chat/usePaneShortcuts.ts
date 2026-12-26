import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { useEffect, useEffectEvent } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { resolveShortcutCommand, type ShortcutMatchContext } from "../../keybindings";
import { isMacPlatform } from "../../lib/utils";
import { OPEN_LAYER } from "./useChatShortcuts";

export type PaneShortcut = "closePane" | "leaveSplit" | "sideChat" | "terminal" | "viewMode";

/** Claude Code desktop's shortcuts for keys T3 Code leaves free. */
export function paneShortcutFor(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "repeat"
  >,
  isMac: boolean,
): PaneShortcut | null {
  if (event.shiftKey || event.repeat) return null;
  // A layout such as Thai types no Latin letters, so there the key's place decides.
  const pressed = (key: string, code: string) =>
    event.key.toLowerCase() === key || (/^[^\x00-\x7f]$/.test(event.key) && event.code === code);
  const modifiers = `${event.metaKey ? "m" : ""}${event.ctrlKey ? "c" : ""}${event.altKey ? "a" : ""}`;
  if (modifiers === (isMac ? "m" : "c")) {
    if (pressed("\\", "Backslash")) return "closePane";
    if (pressed(";", "Semicolon")) return "sideChat";
  }
  if (modifiers === "c") {
    if (pressed("`", "Backquote")) return "terminal";
    if (pressed("o", "KeyO")) return "viewMode";
  }
  return modifiers === (isMac ? "mc" : "ca") && pressed("w", "KeyW") ? "leaveSplit" : null;
}

/**
 * Runs the pane shortcuts of the main chat. They are not keybinding commands: a server of this
 * version would reject them in the user's file. A key the user bound to a command stays theirs.
 */
export function usePaneShortcuts(input: {
  readonly enabled: boolean;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly getShortcutContext: () => ShortcutMatchContext;
  /** False when the shortcut has nothing to act on, which leaves the key to the page. */
  readonly run: (shortcut: PaneShortcut) => boolean;
}) {
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || isCommandPaletteOpen(window)) return;
    const shortcut = paneShortcutFor(event, isMacPlatform(navigator.platform));
    if (shortcut === null) return;
    const context = input.getShortcutContext();
    // Control characters belong to the program in the terminal.
    if (context.terminalFocus && !event.metaKey && shortcut !== "terminal") return;
    if (resolveShortcutCommand(event, input.keybindings, { context }) !== null) return;
    if (document.querySelector(OPEN_LAYER) || !input.run(shortcut)) return;
    event.preventDefault();
    event.stopPropagation();
  });
  const { enabled } = input;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the window to the pane shortcuts
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [enabled]);
}
