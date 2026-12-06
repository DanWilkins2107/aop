// Imports the `mcp` entry of each extension the last build compiled in, in config order. The build
// record is the list, so only what was compiled from a reviewed copy is ever run.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { LoadedExtension } from "./types.js";

const BuildRecord = z.object({
  extensions: z.array(z.object({ name: z.string(), entries: z.object({ mcp: z.string().optional() }).loose() })),
});

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The extensions in the build record under `dir` that have an `mcp` entry, with its file. */
function withMcp(dir: string): { name: string; file: string }[] {
  const file = join(dir, "extension-build.json");
  if (!existsSync(file)) return [];
  let record: z.output<typeof BuildRecord>;
  try {
    record = BuildRecord.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    throw new Error(`${file} can't be read: ${messageOf(error)}`, { cause: error });
  }
  return record.extensions.flatMap(({ name, entries }) => (entries.mcp === undefined ? [] : [{ name, file: join(dir, name, entries.mcp) }]));
}

/** The default export of the module at `file`, or undefined if it has none. */
async function defaultOf(file: string): Promise<unknown> {
  const module: unknown = await import(pathToFileURL(file).href);
  return typeof module === "object" && module !== null && "default" in module ? module.default : undefined;
}

/** The build's `mcp` entries under `dir` (`dist/extensions`), imported, or the problems. No build is none. */
export async function loadedExtensions(dir: string): Promise<{ ok: true; extensions: LoadedExtension[] } | { ok: false; problems: string[] }> {
  let found: { name: string; file: string }[];
  try {
    found = withMcp(dir);
  } catch (error) {
    return { ok: false, problems: [messageOf(error)] };
  }
  const extensions: LoadedExtension[] = [];
  const problems: string[] = [];
  for (const { name, file } of found) {
    try {
      extensions.push({ name, exported: await defaultOf(file) });
    } catch (error) {
      problems.push(`Extension "${name}": mcp/index.ts failed to load: ${messageOf(error)}`);
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, extensions };
}
