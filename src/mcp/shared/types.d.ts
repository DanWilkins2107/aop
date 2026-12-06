// Extensions import these as `@aop/mcp`. A declaration file, so type-checking an extension against
// it doesn't pull AOP's own sources in.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

/** The API, as a tool sees it. A refusal or any other failure is thrown as an `ApiFailure`. */
export interface ToolApi {
  /** A JSON route's answer. */
  json<T>(method: string, path: string, body?: unknown): Promise<T>;
  /** A text/plain route's answer, such as a node's context. */
  text(path: string): Promise<string>;
  /**
   * The same API, with every call sent as from this run, in `RUN_ID_HEADER`. The server then refuses
   * writes from a run that has ended, and stage changes from any run but the one on that node.
   */
  asRun(runId: string): ToolApi;
}

/** The text the agent sees, or a whole result. */
export type ToolResult = string | CallToolResult;

/** A tool, as `defineTool` takes it, and as an extension's `mcp/index.ts` lists its own. */
export interface ToolDefinition<Shape extends z.ZodRawShape = z.ZodRawShape> {
  /**
   * snake_case, with no `aop` prefix: clients add the server's name themselves. An extension's tool
   * starts with the extension's name, dashes as `_`, then `_`: `pr-gallery` names `pr_gallery_upload`.
   */
  name: string;
  /** What the agent reads to decide when and how to use the tool. */
  description: string;
  /** Each argument, with a `.describe()` the agent reads. A write tool's `run_id` is added for it. */
  input: Shape;
  /**
   * A tool that changes anything. It takes a required `run_id`, and every API call it makes is sent
   * as from that run, so the server's run guard applies to it.
   */
  writes?: boolean;
  annotations?: ToolAnnotations;
  /** Bump it when what the tool does or returns changes meaning, so overrides written against the old one warn. 1 if not given. */
  version?: number;
  /** Returns the text the agent sees, or a whole result. Throw (as `api` does) to fail: the agent reads the message. */
  run(args: z.output<z.ZodObject<Shape>>, api: ToolApi): Promise<ToolResult>;
}

/** A tool's `run`, as an override sees the layer below it. Its arguments have already passed the tool's input schema. */
export type ToolRun = (args: Record<string, unknown>, api: ToolApi) => Promise<ToolResult>;

/**
 * An extension's override of one of AOP's tools. The tool keeps its name, description and input, so
 * agents call it as before: only what it does changes. Overrides of one tool stack in config order,
 * the last on top, each one's `original` being the layer below.
 */
export interface ToolOverride {
  /** The AOP tool's name, such as `next`. */
  tool: string;
  /** The tool's version the override was written against. A mismatch warns when AOP starts. */
  version: number;
  /** Wraps `original` by calling it, or replaces it by not. On a write tool, `api` already sends calls as from the caller's run. */
  run(args: Record<string, unknown>, api: ToolApi, original: ToolRun): Promise<ToolResult>;
}

/** What an extension's `mcp/index.ts` default-exports. */
export interface McpExtension {
  /** Its own tools. */
  tools?: readonly ToolDefinition[];
  /** Overrides of AOP's tools. */
  overrides?: readonly ToolOverride[];
}

/** One tool, ready to register. Made with `defineTool`. */
export interface AopTool {
  name: string;
  version: number;
  /** What it was made from, for overrides to stack on. */
  definition: ToolDefinition;
  register(server: McpServer, api: ToolApi): void;
}
