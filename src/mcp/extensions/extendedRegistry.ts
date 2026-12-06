// The tools the MCP server offers once `aop serve` has built extensions in: AOP's own, with each
// extension's added and its overrides stacked on.

import { fileURLToPath } from "node:url";
import type { AopTool } from "../shared/types.js";
import { REGISTRY } from "../tools/registry.js";
import { extensionTools } from "./extensionTools.js";
import { loadedExtensions } from "./loadedExtensions.js";

/** Where `aop serve` builds extensions: `dist/extensions`, beside this file's `dist/mcp`. */
const BUILT = fileURLToPath(new URL("../../extensions/", import.meta.url));

/** `REGISTRY` with the extensions built into `dir` applied. Throws, naming every problem, if they clash or won't load. */
export async function extendedRegistry(dir = BUILT): Promise<readonly AopTool[]> {
  const loaded = await loadedExtensions(dir);
  const { tools, problems, warnings, notes } = loaded.ok ? extensionTools(REGISTRY, loaded.extensions) : { tools: [], problems: loaded.problems, warnings: [], notes: [] };
  if (problems.length > 0) throw new Error(`The extensions' MCP tools can't load:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  for (const note of notes) console.log(note);
  for (const warning of warnings) console.warn(warning);
  return tools;
}
