// Finds an agent stage's prompt file. A process file names one in its own folder, or one an extension
// ships as `<extension>:<file>`: a file in its `prompts/` folder, read from the copy `aop serve` built
// into `dist/extensions`, never from the extension's own folder.

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Each built extension with prompts: its name to its built `prompts/` folder. */
export type ExtensionPrompts = ReadonlyMap<string, string>;

/** The built extensions, beside `dist/server`. None when running from `src`, which has no build. */
const BUILT = fileURLToPath(new URL("../../extensions/", import.meta.url));

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** The prompt folders of the extensions built into `dir`, from its `extension-build.json`. */
export function builtExtensionPrompts(dir: string = BUILT): ExtensionPrompts {
  const record = join(dir, "extension-build.json");
  if (!existsSync(record)) return new Map();
  const parsed: unknown = JSON.parse(readFileSync(record, "utf8"));
  const built: unknown[] = isRecord(parsed) && Array.isArray(parsed.extensions) ? parsed.extensions : [];
  return new Map(
    built.flatMap((one) => {
      if (!isRecord(one) || typeof one.name !== "string" || !isRecord(one.entries) || typeof one.entries.prompts !== "string") return [];
      return [[one.name, join(dir, one.name, one.entries.prompts)] as const];
    }),
  );
}

const FROM_EXTENSION = /^([a-z][a-z0-9-]*):(.+)$/;

/** Whether `path` is inside `folder`, once symlinks are followed on both. Both must exist. */
function isInside(folder: string, path: string): boolean {
  const rel = relative(realpathSync.native(folder), realpathSync.native(path));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** Why `path` can't be a prompt from `folder`, or null if it can. `mustBeIn` says where it has to be. */
function promptProblem(label: string, path: string, folder: string, mustBeIn: string): string | null {
  if (!existsSync(path) || !statSync(path).isFile()) return `${label}: prompt file not found: ${path}`;
  // A prompt goes straight to an agent, so a shared process file mustn't be able to point it at the
  // user's own files, such as keys or credentials.
  return isInside(folder, path) ? null : `${label}: prompt must be in ${mustBeIn}`;
}

/**
 * The prompt `setting` names, for the stage `label` of a process file in `baseDir`, and its problem
 * if it can't be used. The path is absolute.
 */
export function stagePrompt(label: string, setting: string, baseDir: string, extensions: ExtensionPrompts): { path: string; problem: string | null } {
  const named = isAbsolute(setting) ? null : FROM_EXTENSION.exec(setting);
  if (named === null) {
    const path = resolve(baseDir, setting);
    return { path, problem: promptProblem(label, path, baseDir, `the stages file's folder: ${setting}`) };
  }
  const extension = named[1]!;
  const folder = extensions.get(extension);
  if (folder === undefined) {
    const problem = `${label}: prompt "${setting}" names the extension "${extension}", which isn't built with a prompts/ folder. Add it to extensions: in config.yaml, then restart \`aop serve\``;
    return { path: resolve(baseDir, setting), problem };
  }
  const path = resolve(folder, named[2]!);
  return { path, problem: promptProblem(label, path, folder, `${extension}'s prompts/ folder: ${setting}`) };
}
