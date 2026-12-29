import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { AgentLaunch, AgentPolicy } from "../shared/types.js";
import { directives, fakeCommand, settle, until, world } from "../../../test-shared/agents.js";
import { combinePolicies } from "./agentPolicy.js";

const TIMEOUT = { timeout: 120_000 };
const LAUNCH: AgentLaunch = { run_id: "r", node_id: "n", project_id: "p", stage: "implement", log_path: "/log", resumes: null, running: [] };

describe("combinePolicies", () => {
  it("merges starts, with later policies winning, until one holds", () => {
    const first: AgentPolicy = { start: () => ({ command: "claude", env: { A: "1", B: "1" } }) };
    const second: AgentPolicy = { start: () => ({ env: { B: "2" } }) };
    expect(combinePolicies([first, second]).start(LAUNCH)).toEqual({ command: "claude", env: { A: "1", B: "2" } });
    expect(combinePolicies([first, { start: () => null }]).start(LAUNCH)).toBeNull();
    expect(combinePolicies([first, { start: () => ({ fail: "full" }) }, second]).start(LAUNCH)).toEqual({ fail: "full" });
    expect(combinePolicies([]).start(LAUNCH)).toEqual({});
  });

  it("holds the launch when a policy throws, and pauses nothing", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const oops = () => {
      throw new Error("oops");
    };
    const broken: AgentPolicy = { start: oops, pause: oops };
    expect(combinePolicies([broken]).start(LAUNCH)).toBeNull();
    expect(combinePolicies([broken]).pause("r")).toBeNull();
    expect(combinePolicies([broken, { start: () => ({}), pause: () => "full" }]).pause("r")).toBe("full");
    expect(logged).toHaveBeenCalledTimes(3);
    logged.mockRestore();
  });
});

describe("an agent policy", () => {
  it("chooses an agent's command and environment, but not AOP's own variables", TIMEOUT, async () => {
    const w = await world({
      claude: true,
      policies: [{ start: () => ({ command: `${fakeCommand} --chosen`, env: { AOP_CHOSEN: "work", AOP_RUN_ID: "forged" } }) }],
    });
    const file = w.file("start.json");
    const node = await w.create(directives(`record ${file}`, "hang"));
    const run = await w.runStarted(node.id);
    const { argv, env } = await until("the start to be recorded", () => {
      try {
        return JSON.parse(readFileSync(file, "utf8")) as { argv: string[]; env: Record<string, string> };
      } catch {
        return null;
      }
    });
    expect(argv).toContain("--chosen");
    expect(env["AOP_CHOSEN"]).toBe("work");
    expect(env["AOP_RUN_ID"]).toBe(run.id);
  });

  it("holds a node, then pauses its agent and resumes the session once let", TIMEOUT, async () => {
    const launches: AgentLaunch[] = [];
    const state = { hold: true, pause: false };
    const policy: AgentPolicy = {
      start(launch) {
        if (state.hold) return null;
        launches.push(launch);
        return {};
      },
      pause: () => (state.pause ? "work is full" : null),
    };
    const w = await world({ claude: true, policies: [policy], reconcileIntervalMs: 100 });
    const node = await w.create(directives("hang"));
    await settle();
    expect(w.runs(node.id)).toEqual([]);
    expect(w.node(node.id).claimed_by).toBeNull();

    state.hold = false;
    const first = await w.runStarted(node.id);
    const session = await until("the session to be recorded", () => w.runs(node.id)[0]?.session_id);

    Object.assign(state, { hold: true, pause: true });
    const [ended] = await w.runsEnded(node.id);
    expect(ended).toMatchObject({ end_reason: "shutdown" });
    expect(readFileSync(first.log_path, "utf8")).toContain("[aop] paused: work is full");
    expect(w.node(node.id)).toMatchObject({ stage: "implement", claimed_by: null });

    Object.assign(state, { hold: false, pause: false });
    const second = await w.runStarted(node.id, 2);
    expect(launches.map(({ run_id, resumes }) => ({ run_id, resumes }))).toEqual([
      { run_id: first.id, resumes: null },
      { run_id: second.id, resumes: first.id },
    ]);
    expect(readFileSync(second.log_path, "utf8")).toContain(`--resume ${session}`);
  });

  it("fails a running agent, and a retry starts a new session", TIMEOUT, async () => {
    const launches: AgentLaunch[] = [];
    let full = false;
    const policy: AgentPolicy = {
      start(launch) {
        launches.push(launch);
        return {};
      },
      pause: () => (full ? { fail: "work is full" } : null),
    };
    const w = await world({ claude: true, policies: [policy], reconcileIntervalMs: 100 });
    const node = await w.create(directives("hang"));
    const first = await w.runStarted(node.id);
    await until("the session to be recorded", () => w.runs(node.id)[0]?.session_id);

    full = true;
    const [ended] = await w.runsEnded(node.id);
    expect(ended).toMatchObject({ end_reason: "failed" });
    expect(readFileSync(first.log_path, "utf8")).toContain("[aop] stopped: work is full");
    expect(w.node(node.id)).toMatchObject({ stage: "failed", return_stage: "implement", claimed_by: null });

    full = false;
    expect((await w.call("POST", `/nodes/${node.id}/retry`, {})).status).toBe(200);
    await w.runStarted(node.id, 2);
    expect(launches.map(({ resumes }) => resumes)).toEqual([null, null]);
  });

  it("is told which agents are running", TIMEOUT, async () => {
    const launches: AgentLaunch[] = [];
    const policy: AgentPolicy = {
      start(launch) {
        launches.push(launch);
        return {};
      },
    };
    const w = await world({ claude: true, policies: [policy] });
    const first = await w.runStarted((await w.create(directives("hang"))).id);
    await w.runStarted((await w.create(directives("hang"))).id);
    expect(launches.map(({ running }) => running)).toEqual([[], [first.id]]);
  });

  it("fails a queued node instead of starting its agent", TIMEOUT, async () => {
    const w = await world({ claude: true, policies: [{ start: () => ({ fail: "work is full" }) }] });
    const node = await w.create(directives("hang"));
    const [ended] = await w.runsEnded(node.id);
    expect(ended).toMatchObject({ end_reason: "failed", pid: null });
    expect(readFileSync(ended!.log_path, "utf8")).toContain("[aop] work is full");
    expect(w.node(node.id)).toMatchObject({ stage: "failed", return_stage: "implement", claimed_by: null });
    await settle();
    expect(w.runs(node.id)).toHaveLength(1);
  });
});
