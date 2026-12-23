// The extensions page's list: the ones `config.yaml` lists, then the rest of the catalogue. Reads the
// config and the build's record each time, so a build that failed since this server started shows too.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { ExtensionView } from "../../shared/extensions/types.js";
import { ConfigError } from "../shared/errors.js";
import { aopHome, configPath, resolveConfigPath } from "../shared/paths.js";
import { parseYamlFile } from "../shared/yamlFile.js";
import { EXTENSION_CATALOGUE } from "./extensionCatalogue.js";

const BUILT = fileURLToPath(new URL("../../../dist/extensions", import.meta.url));

const listedSchema = z.object({ extensions: z.array(z.string().trim().min(1)).nullish() });

/** What `aop serve`'s build of the extensions recorded. */
const recordSchema = z.object({
  extensions: z.array(z.object({ path: z.string(), entries: z.record(z.string(), z.string()) })),
  failed: z.object({ path: z.string(), problem: z.string() }).nullish(),
});

type BuildRecord = z.infer<typeof recordSchema>;

function readRecord(dir: string): BuildRecord {
  const file = join(dir, "extension-build.json");
  return existsSync(file) ? recordSchema.parse(JSON.parse(readFileSync(file, "utf8"))) : { extensions: [] };
}

/** The folders `config.yaml` lists, with links followed as the build does. */
function listedFolders(home: string): string[] {
  const file = configPath(home);
  const parsed = parseYamlFile(file);
  if (!parsed.ok) throw new ConfigError(parsed.problems);
  const listed = listedSchema.safeParse(parsed.value);
  if (!listed.success) throw new ConfigError([`${file}: extensions: must be a list of folders`]);
  return (listed.data.extensions ?? []).map((setting) => {
    const path = resolveConfigPath(home, setting);
    return existsSync(path) ? realpathSync(path) : path;
  });
}

function problemWith(path: string, record: BuildRecord): string | null {
  if (record.failed?.path === path) return record.failed.problem;
  if (record.extensions.some((built) => built.path === path)) return null;
  return existsSync(path) ? "It isn't in the latest build. Restart `aop serve` to build it." : `${path} doesn't exist.`;
}

function catalogued(name: string): Pick<ExtensionView, "name" | "description" | "url"> {
  const entry = EXTENSION_CATALOGUE.find(({ id }) => id === name);
  if (entry === undefined) return { name, description: null, url: null };
  return { name, description: entry.description, url: entry.folder === null ? entry.repo : `${entry.repo}/tree/HEAD/${entry.folder}` };
}

/** Every extension installed or in the catalogue, installed ones first, in config order. `built` is where `aop serve` builds them. */
export function listExtensions(home: string = aopHome(), built: string = BUILT): ExtensionView[] {
  const record = readRecord(built);
  const installed = listedFolders(home).map((path) => {
    const entries = Object.keys(record.extensions.find((one) => one.path === path)?.entries ?? {});
    return { ...catalogued(basename(path)), installed: { path, entries, problem: problemWith(path, record) } };
  });
  const names = new Set(installed.map(({ name }) => name));
  const available = EXTENSION_CATALOGUE.filter(({ id }) => !names.has(id)).map(({ id }) => ({ ...catalogued(id), installed: null }));
  return [...installed, ...available];
}
