// Extensions' commands. `aop serve` builds each extension's `cli` entry into `dist/extensions`,
// recorded in `extension-build.json`, so a plain `aop` sees the extensions the server it talks to
// was built with. Each entry default-exports a list of commands to add and overrides of commands
// already there, layered on AOP's in config order like the web's `extendable`. Its types are
// `@aop/cli`, which is `shared/types.d.ts`; the build refuses an entry exporting anything else.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { CliLayers, Command, CommandOverride, ListedCommand } from "../shared/command.js";
import { CliFailure } from "../shared/cliFailure.js";
import { UsageError } from "../shared/errors.js";
import { COMMANDS } from "./registry.js";

/** One extension's `cli` entry: what it adds and overrides. */
export interface CliExtension {
  extension: string;
  layers: CliLayers;
}

type Warn = (text: string) => void;

/** The built extensions, beside `dist/cli`. None when running from `src`, which has no build. */
const BUILT = fileURLToPath(new URL("../../extensions/", import.meta.url));

const isCommand = (layer: Command | CommandOverride): layer is Command => "name" in layer;

/** Whether the error is how a command reports its own result, which an override passes on as it is. */
const isOutcome = (error: unknown) => error instanceof UsageError || error instanceof CliFailure;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Stacks `layer` on `below`. If the override throws before running `Original`, it's skipped
 * with a warning and `below` runs; once `Original` has run, its errors are the command's.
 */
function layered(extension: string, layer: CommandOverride, below: ListedCommand, warn: Warn): ListedCommand {
  return {
    ...below,
    usage: layer.usage ?? below.usage,
    help: layer.help ?? below.help,
    async run(c, argv) {
      let reached = false;
      const Original: Command = {
        ...below,
        run: (oc, oargv) => {
          reached = true;
          return below.run(oc, oargv);
        },
      };
      try {
        return await layer.run(c, argv, Original);
      } catch (error) {
        if (reached || isOutcome(error)) throw error;
        warn(`${extension}'s override of ${layer.id} failed, so it's skipped: ${messageOf(error)}`);
        return below.run(c, argv);
      }
    },
  };
}

/** Adds `command` from `extension`, unless a command already has its name. */
function add(list: ListedCommand[], extension: string, command: Command, warn: Warn): void {
  const taken = list.find((other) => other.name === command.name);
  if (taken !== undefined) {
    warn(`${extension}'s command "${command.name}" is skipped, as ${taken.extension ?? "AOP"} already has one.`);
    return;
  }
  list.push({ ...command, id: `${extension}.cli.${command.name}`, extension });
}

function override(list: ListedCommand[], extension: string, layer: CommandOverride, warn: Warn): void {
  const index = list.findIndex((command) => command.id === layer.id);
  const below = list[index];
  if (below === undefined) {
    warn(`${extension} overrides ${layer.id}, but there's no such command.`);
    return;
  }
  if (layer.version !== below.version) warn(`${extension} overrides ${layer.id} v${layer.version}, but its command is v${below.version}.`);
  list[index] = layered(extension, layer, below, warn);
}

/** AOP's commands with `extensions` layered on, in order. Each extension can override what an earlier one added. */
export function extendCommands(extensions: readonly CliExtension[], warn: Warn): ListedCommand[] {
  const list: ListedCommand[] = COMMANDS.map((command) => ({ ...command, id: `aop.cli.${command.name}` }));
  for (const { extension, layers } of extensions) {
    for (const layer of layers) {
      if (isCommand(layer)) add(list, extension, layer, warn);
      else override(list, extension, layer, warn);
    }
  }
  return list;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Whether `value` is a layer an entry can export: a command, or an override. */
function isLayer(value: unknown): value is Command | CommandOverride {
  if (!isRecord(value) || typeof value.version !== "number" || typeof value.run !== "function") return false;
  if ("name" in value) return typeof value.name === "string" && Array.isArray(value.usage);
  return typeof value.id === "string";
}

/** The built extensions with a `cli` entry, in config order, from `extension-build.json`. */
function builtEntries(dir: string): { extension: string; file: string }[] {
  const record = join(dir, "extension-build.json");
  if (!existsSync(record)) return [];
  const parsed: unknown = JSON.parse(readFileSync(record, "utf8"));
  const built: unknown[] = isRecord(parsed) && Array.isArray(parsed.extensions) ? parsed.extensions : [];
  return built.flatMap((one) => {
    if (!isRecord(one) || typeof one.name !== "string" || !isRecord(one.entries) || typeof one.entries.cli !== "string") return [];
    return [{ extension: one.name, file: join(dir, one.name, one.entries.cli) }];
  });
}

async function loadOne(extension: string, file: string, warn: Warn): Promise<CliExtension | null> {
  let loaded: unknown;
  try {
    const module: unknown = await import(pathToFileURL(file).href);
    loaded = isRecord(module) ? module.default : undefined;
  } catch (error) {
    warn(`${extension}'s commands are skipped, as they failed to load: ${messageOf(error)}`);
    return null;
  }
  if (!Array.isArray(loaded) || !loaded.every((layer) => isLayer(layer))) {
    warn(`${extension}'s commands are skipped, as its cli entry must default-export a list of commands and overrides.`);
    return null;
  }
  return { extension, layers: loaded };
}

/** Each built extension's `cli` entry, from `dir`. One that fails to load is skipped with a warning, so the rest still work. */
export async function loadCliExtensions(warn: Warn, dir = BUILT): Promise<CliExtension[]> {
  const loaded: CliExtension[] = [];
  for (const { extension, file } of builtEntries(dir)) {
    const one = await loadOne(extension, file, warn);
    if (one !== null) loaded.push(one);
  }
  return loaded;
}
