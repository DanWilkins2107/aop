import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { readRestart, relauncherFor, SELF_BUILT_ENV, withAgentLimit } from "./relaunch.js";
import { runBuilt } from "./selfBuild.js";

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aop-relaunch-")));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

const send = () => true;

/** Runs `script` as the built server. */
function run(script: string) {
  const main = join(tempDir(), "main.mjs");
  writeFileSync(main, script);
  return runBuilt(main, ["serve", "--agents=1"], process.env);
}

describe("withAgentLimit", () => {
  it("replaces the limit however it was given, and keeps the rest", () => {
    expect(withAgentLimit(["serve", "--agents", "2", "--port=1"], 5)).toEqual(["serve", "--port=1", "--agents=5"]);
    expect(withAgentLimit(["serve", "--agents=2", "--port", "1"], null)).toEqual(["serve", "--port", "1"]);
    expect(withAgentLimit(["serve"], 0)).toEqual(["serve", "--agents=0"]);
  });
});

describe("relauncherFor", () => {
  it("is there only for a server that `aop serve` built and can hear", () => {
    expect(relauncherFor({ env: { [SELF_BUILT_ENV]: "1" }, send })).toBeDefined();
    expect(relauncherFor({ env: {}, send })).toBeUndefined();
    expect(relauncherFor({ env: { [SELF_BUILT_ENV]: "1" } })).toBeUndefined();
  });

  it("finds the prompts of an extension added since the last build, and a listed one's problems", () => {
    const home = tempDir();
    const extension = join(home, "added");
    mkdirSync(join(extension, "prompts"), { recursive: true });
    const env = { [SELF_BUILT_ENV]: "1", AOP_HOME: home };
    writeFileSync(join(home, "config.yaml"), "extensions: [./added]\n");
    expect(relauncherFor({ env, send })?.extensions()).toEqual({ problems: [], prompts: new Map([["added", join(extension, "prompts/")]]) });
    writeFileSync(join(home, "config.yaml"), "extensions: [./gone]\n");
    expect(relauncherFor({ env, send })?.extensions().problems.join("\n")).toContain("isn't a folder");
  });
});

describe("runBuilt", () => {
  it("runs the server again with the limit it asked for", async () => {
    const asks = `process.send({ type: "aop_restart", agentLimit: 3 }, undefined, undefined, () => process.exit(0));`;
    expect(await run(asks)).toEqual({ code: 0, again: ["serve", "--agents=3"] });
  });

  it("stops with the server's exit code when it didn't ask", async () => {
    expect(await run("process.exitCode = 4;")).toEqual({ code: 4, again: null });
    expect(readRestart({ type: "other", agentLimit: 3 })).toBeNull();
  });
});
