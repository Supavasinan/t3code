import { RunId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { takeNewArtifactUrl } from "./useOpenNewArtifacts";

const run = RunId.make("run-2");
const reply = (text: string, runId = run, streaming = false) =>
  ({ role: "assistant", text, runId, streaming }) as const;
const old = reply("https://claude.ai/artifact/old", RunId.make("run-1"));
const made = reply("Done: https://claude.ai/artifact/new#page-two");

it("opens each artifact of the watched run once, after its reply is complete", () => {
  // Only visiting a finished thread opens nothing.
  expect(takeNewArtifactUrl("a", null, [old, made])).toBeNull();

  expect(takeNewArtifactUrl("a", run, [old])).toBeNull();
  expect(takeNewArtifactUrl("a", run, [old, { ...made, streaming: true }])).toBeNull();
  expect(takeNewArtifactUrl("a", run, [old, { ...made, role: "user" }])).toBeNull();
  expect(takeNewArtifactUrl("a", run, [old, made])).toBe("https://claude.ai/artifact/new");
  expect(takeNewArtifactUrl("a", run, [old, made])).toBeNull();
  expect(takeNewArtifactUrl("a", null, [old, made, reply("Again claude.ai", run)])).toBeNull();

  // Another thread's run ended while this one was on screen.
  expect(takeNewArtifactUrl("b", run, [])).toBeNull();
  expect(takeNewArtifactUrl("b", null, [made])).toBe("https://claude.ai/artifact/new");

  // The next run may show the same artifact again.
  const next = RunId.make("run-3");
  expect(takeNewArtifactUrl("a", next, [made, reply(made.text, next)])).not.toBeNull();
});

it("opens no public artifact, and sends nothing along with the address", () => {
  const opened = (text: string) => takeNewArtifactUrl(text, run, [reply(text)]);
  expect(opened("https://claude.ai/public/artifacts/ab-12")).toBeNull();
  expect(opened("https://claude.ai/redirect/artifact/ab-12")).toBeNull();
  expect(opened("https://claude.ai/code/artifact/ab-12?secret=1#more")).toBe(
    "https://claude.ai/code/artifact/ab-12",
  );
});
