import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { aopHome } from "./shared/paths.js";
import type { RestartView } from "../shared/config/types.js";
import type { StagesView } from "../shared/stages/types.js";
import { TEST_MCP_PORT_ENV } from "./testMcpPortEnv.js";
import { CONFIG_YAML, makeHome } from "../../test-shared/harness.js";

const ROOT = resolve(import.meta.dirname, "../..");
const running: ChildProcess[] = [];

afterEach(() => {
  for (const child of running.splice(0)) child.kill();
});

/** A home folder standing in for the user's, so the real `~/.aop` can't be reached. */
function fakeUser(): { home: string; env: NodeJS.ProcessEnv } {
  const home = mkdtempSync(join(aopHome(), "user-"));
  const temp = join(home, "temp");
  mkdirSync(temp);
  const { AOP_HOME: _unused, ...env } = process.env;
  return { home, env: { ...env, HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp, TMPDIR: temp, AOP_PORT: "0" } };
}

function run(script: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, ["--import", "tsx", script, ...args], { cwd: ROOT, env, stdio: ["pipe", "pipe", "pipe", "ipc"] });
  running.push(child);
  let out = "";
  child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => (out += chunk.toString()));
  const messages: unknown[] = [];
  child.on("message", (message) => messages.push(message));
  const exited = new Promise<number | null>((done) => child.on("exit", done));
  return { output: () => out, exited, messages };
}

async function urlFrom(output: () => string, exited: Promise<number | null>): Promise<string> {
  const stopped = exited.then((code) => {
    throw new Error(`exited ${code}: ${output()}`);
  });
  const found = expect
    .poll(() => /http:\/\/127\.0\.0\.1:\d+/.exec(output())?.[0], { timeout: 40_000, interval: 100 })
    .toBeDefined();
  await Promise.race([found, stopped]);
  return /http:\/\/127\.0\.0\.1:\d+/.exec(output())![0];
}

describe("starting the server", () => {
  it("with no config says what to create, and creates nothing", { timeout: 40_000 }, async () => {
    const { home, env } = fakeUser();
    const { output, exited } = run("src/server/main.ts", [], env);
    expect(await exited).toBe(1);
    expect(output()).toContain(join(home, ".aop", "config.yaml"));
    expect(output()).toContain("Create it");
    expect(output()).not.toContain("    at "); // no stack trace
    expect(existsSync(join(home, ".aop"))).toBe(false);
  });

  it("with an empty AOP_HOME says the same, and doesn't create the database", { timeout: 40_000 }, async () => {
    const { home, env } = fakeUser();
    const { output, exited } = run("src/server/main.ts", [], { ...env, AOP_HOME: home });
    expect(await exited).toBe(1);
    expect(output()).toContain(join(home, "config.yaml"));
    expect(existsSync(join(home, "aop.db"))).toBe(false);
  });

  it("with a bad stages file lists the problems", { timeout: 40_000 }, async () => {
    const { env } = fakeUser();
    const home = makeHome({ "stages.yaml": "stages: { a: { turn: agent } }\ntypes: {}\n" });
    const { output, exited } = run("src/server/main.ts", [], { ...env, AOP_HOME: home });
    expect(await exited).toBe(1);
    expect(output()).toContain("agent stage has no prompt");
  });

  it("refuses a repo argument", { timeout: 40_000 }, async () => {
    const { env } = fakeUser();
    const { output, exited } = run("src/server/main.ts", ["some/repo"], { ...env, AOP_HOME: makeHome() });
    expect(await exited).toBe(2);
    expect(output()).toContain("Usage");
  });

  it("refuses an agent limit that isn't a whole number", { timeout: 40_000 }, async () => {
    const { env } = fakeUser();
    const { output, exited } = run("src/server/main.ts", ["--agents=lots"], { ...env, AOP_HOME: makeHome() });
    expect(await exited).toBe(2);
    expect(output()).toContain("Invalid agent limit: lots");
  });

  it("with the MCP port taken says so in one line, and exits", { timeout: 40_000 }, async () => {
    const { env } = fakeUser();
    // A port of the test's own, never MCP_PORT itself.
    const taken = createServer().listen(0, "127.0.0.1");
    await once(taken, "listening");
    try {
      const port = (taken.address() as AddressInfo).port;
      const { output, exited } = run("src/server/main.ts", [], { ...env, AOP_HOME: makeHome(), [TEST_MCP_PORT_ENV]: String(port) });
      expect(await exited).toBe(1);
      expect(output()).toContain(`MCP port ${port} is in use. Is another AOP running?`);
      expect(output()).not.toContain("    at ");
    } finally {
      taken.close();
    }
  });

  it("with a valid config runs with no projects, and the agent limit it was given", { timeout: 40_000 }, async () => {
    const { env } = fakeUser();
    const { output, exited } = run("src/server/main.ts", ["--agents=2"], { ...env, AOP_HOME: makeHome() });
    const url = await urlFrom(output, exited);
    expect(await (await fetch(`${url}/api/projects`)).json()).toEqual([]);
    expect(await (await fetch(`${url}/api/agents/limit`)).json()).toEqual({ limit: 2, running: 0, queued: 0 });
    expect(((await (await fetch(`${url}/api/stages`)).json()) as StagesView).start).toBe("triage");
    // Nothing would start it again.
    expect(await (await fetch(`${url}/api/restart`)).json()).toEqual({ can_restart: false, restarting: false, changed: [] });
    expect((await fetch(`${url}/api/restart`, { method: "POST" })).status).toBe(409);
  });

  it("from `aop serve`, asks for a restart once the config has changed, and exits", { timeout: 60_000 }, async () => {
    const { env } = fakeUser();
    const home = makeHome();
    // As the process that built it starts it, so that it doesn't build this checkout.
    const { output, exited, messages } = run("src/cli/main.ts", ["serve", "--agents=2"], { ...env, AOP_HOME: home, AOP_SELF_BUILT: "1" });
    const restart = `${await urlFrom(output, exited)}/api/restart`;
    await expect.poll(async () => (await fetch(restart)).json()).toEqual({ can_restart: true, restarting: false, changed: [] });

    const config = join(home, "config.yaml");
    appendFileSync(config, "nonsense: true\n");
    expect(((await (await fetch(restart)).json()) as RestartView).changed).toEqual([config]);
    const refusal = await fetch(restart, { method: "POST" });
    expect(refusal.status).toBe(422);
    expect(await refusal.text()).toContain("nonsense");

    writeFileSync(config, `${CONFIG_YAML}# Edited.\n`);
    const answer = await fetch(restart, { method: "POST" });
    expect(await answer.json()).toEqual({ can_restart: true, restarting: true, changed: [config] });
    expect(await exited).toBe(0);
    expect(messages).toEqual([{ type: "aop_restart", agentLimit: 2 }]);
  });
});
