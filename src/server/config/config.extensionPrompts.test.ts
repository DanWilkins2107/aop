import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";
import { ConfigError } from "../shared/errors.js";
import { aopHome } from "../shared/paths.js";
import { builtExtensionPrompts } from "../stages/stagePrompt.js";
import { makeHome, writeFiles } from "../../../test-shared/harness.js";

/** A build of extensions: `review` with prompts, and `tools`, which has none. */
function built(): string {
  const dir = mkdtempSync(join(aopHome(), "built-"));
  const record = { extensions: [{ name: "review", entries: { prompts: "prompts" } }, { name: "tools", entries: { cli: "cli/index.js" } }] };
  writeFiles(dir, {
    "extension-build.json": JSON.stringify(record),
    "review/prompts/check.md": "Check the work.",
    "secret.md": "Not a prompt.",
  });
  return dir;
}

const stages = (prompt: string) => `start: t\nstages:\n  a: { turn: agent, prompt: ${JSON.stringify(prompt)} }\ntypes:\n  t: { start: a, stages: { a: { next: { ok: done } } } }\n`;

function problemsOf(home: string, dir: string): string[] {
  try {
    loadConfig(home, builtExtensionPrompts(dir));
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
}

describe("extension prompts", () => {
  it("reads which built extensions have prompts", () => {
    const dir = built();
    expect(builtExtensionPrompts(dir)).toEqual(new Map([["review", join(dir, "review", "prompts")]]));
    expect(builtExtensionPrompts(join(dir, "none"))).toEqual(new Map());
  });

  it("lets a stage name an extension's prompt, read from the build", () => {
    const dir = built();
    const config = loadConfig(makeHome({ "stages.yaml": stages("review:check.md") }), builtExtensionPrompts(dir));
    const path = join(dir, "review", "prompts", "check.md");
    expect(config.graph.stages.get("a")?.prompt).toBe(path);
    expect(config.prompts.get(path)).toBe("Check the work.");
  });

  it("refuses an extension that isn't built with prompts, or a prompt it doesn't have", () => {
    const dir = built();
    const unknown = problemsOf(makeHome({ "stages.yaml": stages("gone:check.md") }), dir).join();
    expect(unknown).toContain('prompt "gone:check.md" names the extension "gone", which isn\'t built with a prompts/ folder');
    expect(problemsOf(makeHome({ "stages.yaml": stages("tools:check.md") }), dir).join()).toContain('the extension "tools"');
    expect(problemsOf(makeHome({ "stages.yaml": stages("review:none.md") }), dir).join()).toContain("prompt file not found");
  });

  it("refuses a prompt outside the extension's prompts folder", () => {
    const dir = built();
    const problems = problemsOf(makeHome({ "stages.yaml": stages("review:../../secret.md") }), dir).join();
    expect(problems).toContain("prompt must be in review's prompts/ folder: review:../../secret.md");
  });
});
