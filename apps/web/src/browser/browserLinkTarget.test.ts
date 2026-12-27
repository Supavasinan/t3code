import { describe, expect, it } from "vite-plus/test";

import { claudeArtifactId, findClaudeArtifactUrl, resolveLinkTarget } from "./browserLinkTarget";

const click = { metaKey: false, ctrlKey: false };
const target = (url: string, event = click, canOpenInApp = true) =>
  resolveLinkTarget({ url, event, preference: "system", canOpenInApp });

describe("Claude artifact links", () => {
  it("finds the artifact whatever page of it a link names", () => {
    expect(claudeArtifactId("https://claude.ai/artifact/P64B6#page-production")).toBe("P64B6");
    expect(claudeArtifactId("https://claude.ai/code/artifact/ab-12?x=1")).toBe("ab-12");
    expect(claudeArtifactId("https://claude.ai/public/artifacts/ab-12")).toBe("ab-12");
    for (const url of [
      "https://claude.ai/chat/ab-12",
      "https://claude.ai/artifact",
      "https://claude.ai/artifact/…",
      "http://claude.ai/artifact/ab-12",
      "https://claude.ai.example.com/artifact/ab-12",
      "https://example.com/?next=https://claude.ai/artifact/ab-12",
      "not a url",
    ])
      expect(claudeArtifactId(url), url).toBeNull();
  });

  it("finds the last one in a reply, but not one quoted as code", () => {
    const url = "https://claude.ai/artifact/P64B6#page-production";
    expect(findClaudeArtifactUrl(`Updated: **redesign**:\n ${url}\n\nIt has 10 boards.`)).toBe(url);
    expect(findClaudeArtifactUrl(`See [the canvas](${url}).`)).toBe(url);
    expect(findClaudeArtifactUrl(`Old https://claude.ai/artifact/old, new ${url}.`)).toBe(url);
    expect(findClaudeArtifactUrl(`Open \`${url}\` or\n\`\`\`\n${url}\n\`\`\``)).toBeNull();
    expect(findClaudeArtifactUrl("Go to https://claude.ai/settings")).toBeNull();
  });

  it("opens them in the panel while other links keep the setting", () => {
    expect(target("https://claude.ai/artifact/P64B6")).toBe("app");
    expect(target("https://claude.ai/artifact/P64B6", { ...click, metaKey: true })).toBe("system");
    expect(target("https://claude.ai/artifact/P64B6", click, false)).toBe("system");
    expect(target("https://example.com/")).toBe("system");
  });
});
