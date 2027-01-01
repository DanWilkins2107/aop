// `aop serve` and `npm start`: loads the config, takes the lock, opens the database, and starts the
// API, the agents' MCP server, the orchestrator, the scheduler and the command poller in that order. Also owns clean shutdown.

import { parseArgs } from "node:util";
import { ChangeFeed } from "./db/changes.js";
import { loadConfig } from "./config/config.js";
import { openDb, type Db } from "./db/db.js";
import { ConfigError } from "./shared/errors.js";
import { Orchestrator } from "./runs/orchestrator.js";
import { type Relauncher, Restarter } from "./runs/restarter.js";
import { configPath, dbPath } from "./shared/paths.js";
import { CommandPoller } from "./schedule/commandPoller.js";
import { Scheduler } from "./schedule/scheduler.js";
import { extendRoutes, loadServerExtensions, serverApi } from "./http/extensionRoutes.js";
import { createApp } from "./http/api.js";
import { HOSTNAME, serveApp, type RunningServer } from "./http/server.js";
import { MCP_PATH, startMcpServer } from "../mcp/server.js";
import { TEST_MCP_PORT_ENV } from "./testMcpPortEnv.js";
import { DEFAULT_PORT } from "../shared/http/defaultPort.js";
import { MCP_PORT } from "../shared/http/mcpPort.js";
import { acquireServerLock, ServerAlreadyRunning, type ServerLock } from "./os/serverLock.js";

/** The MCP server's fixed port is taken, most likely by another AOP with a different AOP_HOME. */
class McpPortInUse extends Error {
  constructor(port: number) {
    super(`MCP port ${port} is in use. Is another AOP running?`);
    this.name = "McpPortInUse";
  }
}

interface ServeOptions {
  port: number;
  /** The most agents to run at once, or null for no limit. The UI can change it while the server runs. */
  agentLimit: number | null;
}

/** The options, or null after saying what's wrong with them. */
function readOptions(argv: string[], usage: string): ServeOptions | null {
  let values: { port?: string; agents?: string };
  try {
    const parsed = parseArgs({ args: argv, allowPositionals: true, options: { port: { type: "string" }, agents: { type: "string" } } });
    if (parsed.positionals.length > 0) throw new Error("Unexpected argument");
    values = parsed.values;
  } catch {
    console.error(usage);
    return null;
  }
  const portSetting = values.port ?? process.env["AOP_PORT"] ?? String(DEFAULT_PORT);
  const port = Number(portSetting);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`Invalid port: ${portSetting}`);
    return null;
  }
  const agentLimit = values.agents === undefined ? null : Number(values.agents);
  if (agentLimit !== null && (!Number.isInteger(agentLimit) || agentLimit < 0)) {
    console.error(`Invalid agent limit: ${values.agents}. Give a whole number, 0 or more.`);
    return null;
  }
  return { port, agentLimit };
}

/** What a clean shutdown stops, in the order it does. */
interface Running {
  scheduler: Scheduler;
  orchestrator: Orchestrator;
  commandPoller: CommandPoller;
  servers: RunningServer[];
  deactivate: () => void;
  db: Db;
  lock: ServerLock;
}

/** Makes the clean shutdown, which happens once however often it's called, then exits. */
function shutdownOf({ scheduler, orchestrator, commandPoller, servers, db, lock, deactivate }: Running): { stop: () => void; stopping: () => boolean } {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    deactivate();
    scheduler.stop();
    console.log("Stopping agents...");
    void Promise.all([orchestrator.shutdown(), commandPoller.stop()])
      .then(() => Promise.all(servers.map((server) => server.close())))
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        db.close();
        lock.release();
        // Anything left, such as a stuck pipe to a dead agent, shouldn't hold the terminal.
        process.exit(0);
      });
  };
  return { stop, stopping: () => stopping };
}

/** Runs the server and its agents in the foreground until it's told to stop. With a `relauncher`, the UI can restart it. */
export async function runServer(argv: string[], usage: string, relauncher?: Relauncher): Promise<void> {
  const options = readOptions(argv, usage);
  if (options === null) {
    process.exitCode = 2;
    return;
  }
  const { port, agentLimit } = options;

  let db: Db | undefined;
  let lock: ServerLock | undefined;
  let api: RunningServer | undefined;
  let mcpServer: RunningServer | undefined;
  let active: ReturnType<typeof createApp> | undefined;
  try {
    // First, because a missing config is how a machine with no AOP_HOME folder stops here. Read once:
    // edits to it, its process files and their prompts apply when the server next starts.
    const config = loadConfig();
    const warn = (text: string) => console.warn(text);
    const extensions = await loadServerExtensions(serverApi(() => active), warn);
    const extensionRoutes = extendRoutes(extensions, warn);
    const policies = extensions.flatMap(({ agents }) => agents ?? []);
    // Before the database, its migrations and any agent: a second server on this AOP_HOME stops here.
    lock = acquireServerLock();
    db = openDb();
    const changes = new ChangeFeed();
    const orchestrator = new Orchestrator(db, { config, changes, agentLimit, policies });
    const scheduler = new Scheduler(db, { config, changes });
    const commandPoller = new CommandPoller(db, { config, changes });
    const restarter = relauncher && new Restarter({ config, changes, relauncher, agentLimit: () => orchestrator.agentLimit().limit });
    // One set for both servers: the MCP tools call their own copy of the API, which needs the same routes.
    const appOptions = { config, changes, orchestrator, commandPoller, restarter, extensionRoutes };
    // Binding the port comes before touching any agent, so a second server on this port stops here.
    const app = createApp(db, appOptions);
    const server = await serveApp(app, port);
    api = server;
    const url = `http://${HOSTNAME}:${server.port}`;
    lock.setUrl(url);
    active = app;
    console.log(`AOP listening on ${url}`);
    // Before the agents, which reach AOP through it. Always the same port, so a sandbox can allow just that.
    const mcpPort = Number(process.env[TEST_MCP_PORT_ENV] ?? MCP_PORT);
    const mcp = await startMcpServer(db, mcpPort, appOptions).catch((error: unknown) => {
      if ((error as { code?: string }).code === "EADDRINUSE") throw new McpPortInUse(mcpPort);
      throw error;
    });
    mcpServer = mcp;
    const mcpUrl = `http://${HOSTNAME}:${mcp.port}${MCP_PATH}`;
    lock.setMcpUrl(mcpUrl);
    console.log(`AOP MCP listening on ${mcpUrl}`);
    console.log(`Agent limit: ${agentLimit ?? "none"}`);
    console.log(`Config: ${configPath()}`);
    console.log(`Database: ${dbPath()}`);

    const { stop, stopping } = shutdownOf({
      scheduler, orchestrator, commandPoller, servers: [mcp, server], db, lock,
      deactivate: () => {
        active = undefined;
      },
    });
    // SIGHUP is a closed terminal, and on Windows SIGBREAK is Ctrl+Break.
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.on(signal, stop);
    restarter?.start(stop);

    await orchestrator.start(mcpUrl);
    // After the orchestrator, so the first children it creates are picked up straight away.
    if (!stopping()) scheduler.start();
    commandPoller.start();
  } catch (error) {
    active = undefined;
    // Such as the MCP port being taken: neither port should keep the process alive.
    await Promise.all([api?.close(), mcpServer?.close()]).catch(() => undefined);
    db?.close();
    lock?.release();
    // A bad config, a running server or a taken MCP port is the expected failure here: say so, without a stack trace.
    const expected = error instanceof ConfigError || error instanceof ServerAlreadyRunning || error instanceof McpPortInUse;
    console.error(expected ? error.message : error);
    process.exitCode = 1;
  }
}
