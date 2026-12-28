import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { aopHome } from "./shared/paths.js";
import type { RestartView } from "../shared/config/types.js";
import type { StagesView } from "../shared/stages/types.js";
import { TEST_MCP_PORT_ENV } from "./testMcpPortEnv.js";
import { CONFIG_YAML, makeHome } from "../../test-shared/harness.js";
import { serveHere } from "../../test-shared/serveHere.js";

const ROOT = resolve(import.meta.dirname, "../..");
/** The longest to wait for a new process, which has all its code to load: slow on a busy Windows machine. */
const SLOW_START_MS = 90_000;
// Well over the waits inside, so that a stuck wait fails first and says why.
const REAL_PROCESS = { timeout: 300_000 };

type Env = Record<string, string | undefined>;

/** A home folder standing in for the user's, so the real `~/.aop` can't be reached. */
function fakeUser(): { home: string; env: Env } {
  const home = mkdtempSync(join(aopHome(), "user-"));
  const temp = join(home, "temp");
  mkdirSync(temp);
  // Without it, PowerShell on Windows writes its cache to the current folder, which is this repo.
  mkdirSync(join(home, "AppData", "Local"), { recursive: true });
  return { home, env: { AOP_HOME: undefined, HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp, TMPDIR: temp, AOP_PORT: "0" } };
}

describe("starting the server", () => {
  it("with no config says what to create, and creates nothing", async () => {
    const { home, env } = fakeUser();
    const { errors, exitCode } = await serveHere(env, []);
    expect(exitCode).toBe(1);
    expect(errors).toContain(join(home, ".aop", "config.yaml"));
    expect(errors).toContain("Create it");
    expect(errors).not.toContain("    at "); // no stack trace
    expect(existsSync(join(home, ".aop"))).toBe(false);
  });

  it("with an empty AOP_HOME says the same, and doesn't create the database", async () => {
    const { home, env } = fakeUser();
    const { errors, exitCode } = await serveHere({ ...env, AOP_HOME: home }, []);
    expect(exitCode).toBe(1);
    expect(errors).toContain(join(home, "config.yaml"));
    expect(existsSync(join(home, "aop.db"))).toBe(false);
  });

  it("with a bad stages file lists the problems", async () => {
    const { env } = fakeUser();
    const home = makeHome({ "stages.yaml": "stages: { a: { turn: agent } }\ntypes: {}\n" });
    const { errors, exitCode } = await serveHere({ ...env, AOP_HOME: home }, []);
    expect(exitCode).toBe(1);
    expect(errors).toContain("agent stage has no prompt");
  });

  it("refuses a repo argument", async () => {
    const { env } = fakeUser();
    const { errors, exitCode } = await serveHere({ ...env, AOP_HOME: makeHome() }, ["some/repo"]);
    expect(exitCode).toBe(2);
    expect(errors).toContain("Usage");
  });

  it("refuses an agent limit that isn't a whole number", async () => {
    const { env } = fakeUser();
    const { errors, exitCode } = await serveHere({ ...env, AOP_HOME: makeHome() }, ["--agents=lots"]);
    expect(exitCode).toBe(2);
    expect(errors).toContain("Invalid agent limit: lots");
  });

  it("with a valid config runs with no projects, and the agent limit it was given", async () => {
    const { env } = fakeUser();
    const { url, errors } = await serveHere({ ...env, AOP_HOME: makeHome() }, ["--agents=2"]);
    expect(errors).toBe("");
    expect(await (await fetch(`${url}/api/projects`)).json()).toEqual([]);
    expect(await (await fetch(`${url}/api/agents/limit`)).json()).toEqual({ limit: 2, running: 0, queued: 0 });
    expect(((await (await fetch(`${url}/api/stages`)).json()) as StagesView).start).toBe("triage");
    // Nothing would start it again.
    expect(await (await fetch(`${url}/api/restart`)).json()).toEqual({ can_restart: false, restarting: false, changed: [] });
    expect((await fetch(`${url}/api/restart`, { method: "POST" })).status).toBe(409);
  });
});

// Only what needs a process of its own, because each is slow to start: that it exits by itself once
// it has opened a port, and what it tells the process that started it.
describe("a real server process", () => {
  const running: ChildProcess[] = [];
  afterEach(() => {
    for (const child of running.splice(0)) child.kill();
  });

  function run(script: string, args: string[], env: Env) {
    const child = spawn(process.execPath, ["--import", "tsx", script, ...args], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe", "ipc"],
    });
    running.push(child);
    let out = "";
    child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    const messages: unknown[] = [];
    child.on("message", (message) => messages.push(message));
    let closed = false;
    // "close" rather than "exit", so all the output has arrived.
    child.once("close", () => (closed = true));

    /** Waits for `find` to find something. Fails with the output so far, straight away if the process exits first. */
    const waitFor = async <T>(what: string, find: () => T | undefined): Promise<T> => {
      const deadline = Date.now() + SLOW_START_MS;
      for (;;) {
        const over = closed || Date.now() > deadline;
        const found = find();
        if (found !== undefined) return found;
        if (over) throw new Error(`${closed ? `Exited (${child.exitCode})` : "Timed out"} waiting for ${what}. Its output:\n${out}`);
        await sleep(100);
      }
    };
    return {
      output: () => out,
      messages,
      exitCode: () => waitFor("it to exit", () => (closed ? child.exitCode : undefined)),
      url: () => waitFor("its URL", () => /AOP listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(out)?.[1]),
    };
  }

  it("with the MCP port taken says so in one line, and exits", REAL_PROCESS, async () => {
    const { env } = fakeUser();
    // A port of the test's own, never MCP_PORT itself.
    const taken = createServer().listen(0, "127.0.0.1");
    await once(taken, "listening");
    try {
      const port = (taken.address() as AddressInfo).port;
      const { output, exitCode } = run("src/server/main.ts", [], { ...env, AOP_HOME: makeHome(), [TEST_MCP_PORT_ENV]: String(port) });
      expect(await exitCode()).toBe(1);
      expect(output()).toContain(`MCP port ${port} is in use. Is another AOP running?`);
      expect(output()).not.toContain("    at ");
    } finally {
      taken.close();
    }
  });

  it("from `aop serve`, asks for a restart once the config has changed, and exits", REAL_PROCESS, async () => {
    const { env } = fakeUser();
    const home = makeHome();
    // As the process that built it starts it, so that it doesn't build this checkout.
    const { url, exitCode, messages } = run("src/cli/main.ts", ["serve", "--agents=2"], { ...env, AOP_HOME: home, AOP_SELF_BUILT: "1" });
    const restart = `${await url()}/api/restart`;
    await expect
      .poll(async () => (await fetch(restart)).json(), { timeout: 30_000 })
      .toEqual({ can_restart: true, restarting: false, changed: [] });

    const config = join(home, "config.yaml");
    appendFileSync(config, "nonsense: true\n");
    expect(((await (await fetch(restart)).json()) as RestartView).changed).toEqual([config]);
    const refusal = await fetch(restart, { method: "POST" });
    expect(refusal.status).toBe(422);
    expect(await refusal.text()).toContain("nonsense");

    writeFileSync(config, `${CONFIG_YAML}# Edited.\n`);
    const answer = await fetch(restart, { method: "POST" });
    expect(await answer.json()).toEqual({ can_restart: true, restarting: true, changed: [config] });
    expect(await exitCode()).toBe(0);
    expect(messages).toEqual([{ type: "aop_restart", agentLimit: 2 }]);
  });
});
