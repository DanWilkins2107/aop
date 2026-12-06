// How extensions change the tools agents get: each adds tools of its own, named after it, and can
// override AOP's, stacked in config order as component overrides are. A clash refuses them all.

import { z } from "zod";
import { ApiFailure } from "../shared/ApiFailure.js";
import { defineTool } from "../shared/defineTool.js";
import type { AopTool, McpExtension, ToolDefinition, ToolOverride, ToolRun } from "../shared/types.js";
import type { ExtendedTools, LoadedExtension } from "./types.js";

const fn = <T>() => z.custom<T>((value) => typeof value === "function", "must be a function");
const zodShape = z.custom<z.ZodRawShape>(
  (value) => typeof value === "object" && value !== null && Object.values(value).every((arg) => arg instanceof z.ZodType),
  "must map each argument to a zod schema",
);

const Definition = z.object({
  name: z.string(),
  description: z.string().trim().min(1),
  input: zodShape,
  writes: z.boolean().optional(),
  annotations: z.custom<NonNullable<ToolDefinition["annotations"]>>((value) => typeof value === "object" && value !== null).optional(),
  version: z.number().int().positive().optional(),
  run: fn<ToolDefinition["run"]>(),
});
const Override = z.object({ tool: z.string(), version: z.number().int().positive(), run: fn<ToolOverride["run"]>() });
const Exported = z.strictObject({ tools: z.array(Definition).optional(), overrides: z.array(Override).optional() });

const TOOL_NAME = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;

interface Layer {
  extension: string;
  override: ToolOverride;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * `run`, with anything it throws but an `ApiFailure` (the API's own refusals, which pass through)
 * turned into one that names the extension, so the agent sees whose code failed.
 */
function guarded(extension: string, what: string, run: ToolRun): ToolRun {
  return async (args, api) => {
    try {
      return await run(args, api);
    } catch (error) {
      if (error instanceof ApiFailure) throw error;
      console.error(`${what}, from the "${extension}" extension, failed:`, error);
      throw new ApiFailure(`${what}, from the "${extension}" extension, failed: ${messageOf(error)}`);
    }
  };
}

/** The extension's export, or null after saying what's wrong with it. */
function checked({ name, exported }: LoadedExtension, problems: string[]): McpExtension | null {
  if (exported === undefined) {
    problems.push(`Extension "${name}": mcp/index.ts has no default export`);
    return null;
  }
  const parsed = Exported.safeParse(exported);
  if (parsed.success) return parsed.data;
  for (const issue of parsed.error.issues) problems.push(`Extension "${name}": mcp/index.ts: ${issue.path.join(".") || "default export"}: ${issue.message}`);
  return null;
}

/** Why a tool named `name` can't be added, or null if it can. */
function refusal(name: string, prefix: string, owner: string | undefined): string | null {
  if (!TOOL_NAME.test(name)) return "must be snake_case: lowercase letters and digits, joined by single underscores";
  if (!name.startsWith(prefix)) return `must start with ${prefix}`;
  if (owner !== undefined) return `is already ${owner}'s`;
  return null;
}

/** The extension's own tools, each named after it and unclaimed. Records the problems with the rest. */
function ownTools(extension: string, tools: readonly ToolDefinition[], owners: Map<string, string>, problems: string[]): AopTool[] {
  const prefix = `${extension.replaceAll("-", "_")}_`;
  const made: AopTool[] = [];
  for (const tool of tools) {
    const why = refusal(tool.name, prefix, owners.get(tool.name));
    if (why === null) {
      owners.set(tool.name, `the "${extension}" extension`);
      made.push(defineTool({ ...tool, run: guarded(extension, tool.name, (args, api) => tool.run(args, api)) }));
    } else problems.push(`Extension "${extension}": tool ${tool.name} ${why}`);
  }
  return made;
}

/** `tool` with its overrides stacked on, bottom to top. */
function stacked(tool: AopTool, layers: readonly Layer[], warnings: string[]): AopTool {
  if (layers.length === 0) return tool;
  const base: ToolRun = (args, api) => tool.definition.run(args, api);
  const run = layers.reduce((below, { extension, override }) => {
    if (override.version !== tool.version) {
      warnings.push(`The "${extension}" extension overrides ${tool.name} v${override.version}, but AOP's ${tool.name} is v${tool.version}.`);
    }
    return guarded(extension, `The override of ${tool.name}`, (args, api) => override.run(args, api, below));
  }, base);
  return defineTool({ ...tool.definition, run });
}

/** `core` with each extension's tools added and its overrides stacked on, in the order given. */
export function extensionTools(core: readonly AopTool[], extensions: readonly LoadedExtension[]): ExtendedTools {
  const problems: string[] = [];
  const notes: string[] = [];
  const owners = new Map(core.map((tool) => [tool.name, "AOP"]));
  const added: AopTool[] = [];
  const layers: Layer[] = [];
  for (const extension of extensions) {
    const exported = checked(extension, problems);
    if (exported === null) continue;
    const tools = ownTools(extension.name, exported.tools ?? [], owners, problems);
    added.push(...tools);
    const overrides = exported.overrides ?? [];
    for (const override of overrides) {
      if (owners.get(override.tool) === "AOP") layers.push({ extension: extension.name, override });
      else problems.push(`Extension "${extension.name}": overrides ${override.tool}, which isn't one of AOP's tools`);
    }
    notes.push(`Extension "${extension.name}" adds MCP tools [${tools.map((t) => t.name).join(", ")}] and overrides [${overrides.map((o) => o.tool).join(", ")}]`);
  }
  const warnings: string[] = [];
  const tools = [...core.map((tool) => stacked(tool, layers.filter((l) => l.override.tool === tool.name), warnings)), ...added];
  return { tools, problems, warnings, notes };
}
