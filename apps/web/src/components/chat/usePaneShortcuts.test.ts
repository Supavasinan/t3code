import { expect, it } from "vite-plus/test";

import { paneShortcutFor } from "./usePaneShortcuts";

const press = (key: string, code: string, ...held: ReadonlyArray<string>) => ({
  key,
  code,
  metaKey: held.includes("cmd"),
  ctrlKey: held.includes("ctrl"),
  altKey: held.includes("alt"),
  shiftKey: held.includes("shift"),
  repeat: false,
});

it("matches Claude Code's pane keys on every platform and keyboard layout", () => {
  expect(paneShortcutFor(press("\\", "Backslash", "cmd"), true)).toBe("closePane");
  expect(paneShortcutFor(press("\\", "Backslash", "ctrl"), false)).toBe("closePane");
  expect(paneShortcutFor(press("w", "KeyW", "cmd", "ctrl"), true)).toBe("leaveSplit");
  expect(paneShortcutFor(press("w", "KeyW", "ctrl", "alt"), false)).toBe("leaveSplit");
  expect(paneShortcutFor(press("w", "KeyW", "cmd"), true)).toBeNull();
  expect(paneShortcutFor(press("ว", "Semicolon", "cmd"), true)).toBe("sideChat");
  expect(paneShortcutFor(press("o", "KeyO", "ctrl"), true)).toBe("viewMode");
  // Dvorak types R where the O key is.
  expect(paneShortcutFor(press("r", "KeyO", "ctrl"), true)).toBeNull();
  expect(paneShortcutFor(press("o", "KeyO", "cmd", "shift"), true)).toBeNull();
});
