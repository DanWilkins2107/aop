import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, onTestFinished } from "vitest";
import { loadConfig } from "../src/server/config/config.js";
import { ChangeFeed } from "../src/server/db/changes.js";
import { openDb, type Db } from "../src/server/db/db.js";
import { createMcpApp, MCP_PATH } from "../src/mcp/server.js";
import { createApp } from "../src/server/http/api.js";
import type { AgentPolicy } from "../src/server/shared/types.js";
import { Orchestrator } from "../src/server/runs/orchestrator.js";
import { aopHome } from "../src/server/shared/paths.js";
import { isAlive, killTree } from "../src/server/os/osProcesses.js";
import { addProject } from "../src/server/projects/projects.js";
import type { RunRow } from "../src/server/runs/runs.js";
import { serveApp, type RunningServer } from "../src/server/http/server.js";
import type { NodeView } from "../src/shared/nodes/types.js";
import { makeHome, makeRepo } from "./harness.js";

export const ROOT = resolve(import.meta.dirname, "..");
const FAKE_AGENT = join(ROOT, "test-shared", "fixtures", "fake-agent.mjs");
/** The same fake, under a name AOP reads as Claude Code, so it gets the stream-json flags and writes events. */
const FAKE_CLAUDE = join(ROOT, "test-shared", "fixtures", "fake-claude.mjs");
/** And as Codex. */
const FAKE_CODEX = join(ROOT, "test-shared", "fixtures", "fake-codex.mjs");
const TSX_LOADER = pathToFileURL(join(ROOT, "node_modules", "tsx", "dist", "loader.mjs")).href;

/** Runs the real source through tsx, on any platform, as the `aop` command does after `npm link`. */
export function nodeArgs(script: string): string[] {
  return ["--import", TSX_LOADER, join(ROOT, script)];
}

export const fakeCommand = `"${process.execPath}" "${FAKE_AGENT}"`;

export function fakeConfig(extra = "", command = fakeCommand): string {
  return `agent_session_command: ${JSON.stringify(command)}\nagent_timeout_minutes: 5\nstages: ./stages.yaml\n${extra}`;
}

export const directives = (...lines: string[]) => lines.map((line) => `@@${line}`).join("\n");

/** A `@@tool` directive's text: an MCP tool call on the agent's own node, from its own run, such as `toolCall("next", { outcome: "fixed" })`. */
export const toolCall = (name: string, args: Record<string, unknown> = {}) => `tool ${name} ${JSON.stringify({ node_id: "$NODE", run_id: "$RUN", ...args })}`;

/**
 * Gives the system time to do something it mustn't, before checking that it didn't. Only for that: wait
 * for something that should happen with `until` or `expect.poll`, which wait no longer than they need.
 */
export const settle = (ms = 1_500) => new Promise((done) => setTimeout(done, ms));

/** Waits for the process ID that a fake agent's `@@pid` or `@@child` writes to a file. */
export function pidIn(file: string): Promise<number> {
  return until(`a process ID in ${file}`, () => readPid(file));
}

function readPid(file: string): number | null {
  try {
    return Number(readFileSync(file, "utf8")) || null;
  } catch {
    return null;
  }
}

export async function until<T>(what: string | (() => string), check: () => T | undefined | null | false, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${typeof what === "string" ? what : what()}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

export interface World {
  home: string;
  repo: string;
  db: Db;
  url: string;
  /** The MCP endpoint, which fake agents reach through `AOP_MCP_URL` for `@@tool`. */
  mcpUrl: string;
  projectId: string;
  orchestrator: Orchestrator;
  file(name: string): string;
  create(body: string, extra?: Record<string, unknown>): Promise<NodeView>;
  call<T = NodeView>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }>;
  node(id: string): NodeView;
  runs(nodeId: string): RunRow[];
  /** Waits for the node's Nth run (from 1) to have started and its process to be on record. */
  runStarted(nodeId: string, count?: number): Promise<RunRow>;
  /** Waits until the node has this many runs and none is still running. */
  runsEnded(nodeId: string, count?: number): Promise<RunRow[]>;
  atStage(nodeId: string, stage: string): Promise<NodeView>;
  /** Records a process ID the test will check, and clear up if the code under test leaves it. */
  pidIfReady(name: string): number | null;
  pidFrom(name: string): Promise<number>;
  /** Restarts the orchestrator and the API apps with the config read again, as restarting `aop serve` would. */
  restartOrchestrator(options?: { graceMs?: number }): Promise<void>;
  /** Happens by itself when the test finishes. Calling it again does nothing. */
  close(): Promise<void>;
}

/** A stage can be several agents away, each a process that starts slowly on a busy machine. */
const STAGE_TIMEOUT_MS = 60_000;

/** Stopping agents and the server is slow on Windows, where each process lookup is a PowerShell call. */
const CLOSE_TIMEOUT_MS = 60_000;

/**
 * A real server and orchestrator on a free port, in a throwaway AOP_HOME, launching fake agents that
 * call AOP's MCP tools. Only ever launches `fakeCommand`, or its Claude Code or Codex likeness with `claude` or `codex`. Call it
 * inside a test or `beforeEach`: it closes itself when the test finishes, pass or fail, and puts the
 * environment back even if it fails to start.
 */
export async function world(
  options: { config?: string; graceMs?: number; reconcileIntervalMs?: number; home?: Record<string, string>; claude?: boolean; codex?: boolean; policies?: AgentPolicy[] } = {},
): Promise<World> {
  const outer = { home: process.env["AOP_HOME"], url: process.env["AOP_URL"] };
  const fake = options.claude ? FAKE_CLAUDE : options.codex ? FAKE_CODEX : FAKE_AGENT;
  const home = makeHome({ "config.yaml": fakeConfig(options.config, `"${process.execPath}" "${fake}"`), ...options.home });
  expect(readFileSync(join(home, "config.yaml"), "utf8")).toContain(fake.replaceAll("\\", "\\\\"));

  // What to undo, filled in as each part starts so that a failed start is undone too. Run in reverse,
  // every step even if one throws, and only once.
  const undo: (() => unknown)[] = [];
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      const errors: unknown[] = [];
      for (const step of undo.reverse()) await Promise.resolve().then(step).catch((error: unknown) => errors.push(error));
      if (errors.length > 0) throw errors[0];
    })());
  onTestFinished(close, CLOSE_TIMEOUT_MS);

  process.env["AOP_HOME"] = home;
  undo.push(() => {
    process.env["AOP_HOME"] = outer.home;
    if (outer.url === undefined) delete process.env["AOP_URL"];
    else process.env["AOP_URL"] = outer.url;
  });

  const pids = new Set<number>();
  // Only ever process IDs that a fake agent reported in this test.
  undo.push(async () => {
    for (const pid of pids) if (isAlive(pid)) await killTree(pid);
  });

  const db = openDb();
  undo.push(() => db.close());
  const repo = makeRepo();
  const project = addProject(db, { repo_path: repo });
  const changes = new ChangeFeed();
  const scratch = mkdtempSync(join(aopHome(), "scratch-"));
  mkdirSync(scratch, { recursive: true });

  // Read once, as `aop serve` does, and again on a restart.
  let config = loadConfig();
  const makeOrchestrator = (graceMs?: number) =>
    new Orchestrator(db, {
      config,
      changes,
      policies: options.policies ?? [],
      graceMs: graceMs ?? options.graceMs ?? 500,
      ...(options.reconcileIntervalMs === undefined ? {} : { reconcileIntervalMs: options.reconcileIntervalMs }),
    });
  const holder = { current: makeOrchestrator() };
  // The API reaches the orchestrator through this, so that a test can restart it behind a running server.
  const proxy = new Proxy({} as Orchestrator, {
    get(_target, name) {
      const value = holder.current[name as keyof Orchestrator] as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(holder.current) : value;
    },
  });
  const makeApps = () => {
    const api = createApp(db, { config, changes, orchestrator: proxy });
    return { api, mcp: createMcpApp(createApp(db, { config, changes, orchestrator: proxy })) };
  };
  let apps = makeApps();
  const server: RunningServer = await serveApp({ fetch: (request) => apps.api.fetch(request) }, 0);
  undo.push(() => server.close());
  const url = `http://127.0.0.1:${server.port}`;
  process.env["AOP_URL"] = url;
  const mcp = await serveApp({ fetch: (request) => apps.mcp.fetch(request) }, 0);
  undo.push(() => mcp.close());
  const mcpUrl = `http://127.0.0.1:${mcp.port}${MCP_PATH}`;
  undo.push(() => holder.current.shutdown());
  await holder.current.start(mcpUrl);

  const self: World = {
    home,
    repo,
    db,
    url,
    mcpUrl,
    projectId: project.id,
    get orchestrator() {
      return holder.current;
    },
    file: (name) => join(scratch, name),
    async call<T = NodeView>(method: string, path: string, body?: unknown) {
      const init: RequestInit = { method };
      if (body !== undefined) init.body = JSON.stringify(body);
      const response = await fetch(`${url}/api${path}`, init);
      const text = await response.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // The log and the context are plain text.
      }
      return { status: response.status, body: parsed as T };
    },
    async create(body, extra = {}) {
      const res = await self.call<NodeView>("POST", `/projects/${project.id}/nodes`, {
        type: "hotfix",
        title: "A node",
        body,
        ...extra,
      });
      if (res.status !== 201) throw new Error(`create failed: ${JSON.stringify(res.body)}`);
      return res.body;
    },
    node: (id) => db.prepare("SELECT * FROM nodes WHERE id = ?").get(id) as NodeView,
    runs: (nodeId) => db.prepare("SELECT * FROM runs WHERE node_id = ? ORDER BY rowid").all(nodeId) as RunRow[],
    async runStarted(nodeId, count = 1) {
      return until(`run ${count} on ${nodeId} to start`, () => {
        const run = self.runs(nodeId)[count - 1];
        if (!run) return null;
        const recorded = db.prepare("SELECT process_start FROM agent_processes WHERE id = ?").get(run.id) as
          | { process_start: string | null }
          | undefined;
        return (run.status === "running" && recorded?.process_start) || run.status === "exited" ? run : null;
      });
    },
    async runsEnded(nodeId, count = 1) {
      return until(`${count} runs on ${nodeId} to end`, () => {
        const runs = self.runs(nodeId);
        return runs.length >= count && runs.every((run) => run.status === "exited") ? runs : null;
      });
    },
    async atStage(nodeId, stage) {
      await until(`${nodeId} to reach ${stage}, now ${self.node(nodeId).stage}`, () => self.node(nodeId).stage === stage, STAGE_TIMEOUT_MS);
      return self.node(nodeId);
    },
    pidIfReady(name) {
      const pid = readPid(self.file(name));
      if (pid) pids.add(pid);
      return pid;
    },
    pidFrom(name) {
      return until(`a process ID in ${self.file(name)}`, () => self.pidIfReady(name));
    },
    async restartOrchestrator({ graceMs } = {}) {
      await holder.current.shutdown();
      config = loadConfig();
      apps = makeApps();
      holder.current = makeOrchestrator(graceMs);
      await holder.current.start(mcpUrl);
    },
    close,
  };
  return self;
}
