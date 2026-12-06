import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { onTestFinished } from "vitest";
import { createMcpApp, MCP_PATH } from "../server.js";
import { createApp } from "../../server/http/api.js";
import { getNodeRow } from "../../server/nodes/nodes.js";
import { beginRun, closeRun, runningRuns } from "../../server/runs/runs.js";
import { harness, type Harness } from "../../../test-shared/harness.js";
import type { AopTool } from "../shared/types.js";
import { resultText } from "./resultText.helpers.js";

export interface McpHarness extends Harness {
  /** Calls a tool through a real MCP client, so its input schema is checked as an agent's call would be. */
  tool(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
  /** A tool's text, failing the test if the tool failed. */
  text(name: string, args?: Record<string, unknown>): Promise<string>;
  /** What `tools/list` offers. */
  tools(): Promise<Tool[]>;
  /** A listed tool, with its arguments' names and the required ones, sorted. Fails the test if it isn't listed. */
  listed(name: string): Promise<Tool & { required: string[]; arguments: string[] }>;
  /**
   * Opens a running agent run, as a launch does, and returns its ID for a write tool's `run_id`. On
   * this node, which the run then claims, or else on a new node of its own.
   */
  run(nodeId?: string): Promise<string>;
  /** A new run on the node, as if AOP had launched another agent there, once any earlier one has ended. */
  rerun(nodeId: string): Promise<string>;
}

/**
 * A `harness()`, plus an MCP client talking to the MCP app over the same database, in-process. Call it
 * inside a test or `beforeEach`: it closes itself when the test finishes.
 */
export async function mcpHarness(overrides: Record<string, string> = {}, tools?: readonly AopTool[]): Promise<McpHarness> {
  const h = harness(overrides);
  // Rebuilt when the harness restarts with a new config.
  let built = { config: h.config(), app: createMcpApp(createApp(h.db, { config: h.config() }), tools) };
  const mcpApp = () => {
    if (built.config !== h.config()) built = { config: h.config(), app: createMcpApp(createApp(h.db, { config: h.config() }), tools) };
    return built.app;
  };
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1${MCP_PATH}`), {
    // No socket: every request goes straight to the app, addressed as a local client's would be.
    fetch: async (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set("host", "127.0.0.1");
      return mcpApp().request(String(url), { ...init, headers });
    },
  });
  const client = new Client({ name: "aop-test", version: "0.0.0" });
  await client.connect(transport);
  onTestFinished(() => client.close());

  const tool: McpHarness["tool"] = async (name, args = {}) => (await client.callTool({ name, arguments: args })) as CallToolResult;
  const run: McpHarness["run"] = async (nodeId) => {
    const id = nodeId ?? (await h.create("dev")).id;
    return beginRun(h.db, getNodeRow(h.db, id), randomUUID(), "unused.log").id;
  };
  return {
    ...h,
    tool,
    async text(name, args) {
      const result = await tool(name, args);
      if (result.isError) throw new Error(`${name} failed: ${resultText(result)}`);
      return resultText(result);
    },
    async tools() {
      return (await client.listTools()).tools;
    },
    async listed(name) {
      const found = (await client.listTools()).tools.find((t) => t.name === name);
      if (found === undefined) throw new Error(`${name} isn't listed`);
      const { required = [], properties = {} } = found.inputSchema;
      return { ...found, required: required.toSorted(), arguments: Object.keys(properties).toSorted() };
    },
    run,
    rerun(nodeId) {
      for (const open of runningRuns(h.db).filter((r) => r.node_id === nodeId)) closeRun(h.db, open, "reported", 0);
      h.db.prepare("UPDATE nodes SET claimed_by = NULL WHERE id = ?").run(nodeId);
      return run(nodeId);
    },
  };
}
